// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T050: bisect labels in the history view and the dropped `bisect` scope (feature 024 contract Δ6, spec FR-016, FR-017, FR-021).
// Control: add the bisect refs to the start points; the "no extra rows" case must fail.

import { expect } from "bun:test";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { gitOut, gitRun } from "./remote-fixtures";
import { allRows, load, opened } from "./history-view-harness";
import { caseTest } from "./service-harness";
import { hostFor, register, TIMEOUT_MS, withSync } from "./sync-harness";
import { approved, linear, merges, run, SHELL } from "./bisect-harness";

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

  caseTest("T097", "FR-022: the mark that ends the bisect keeps HEAD and refsDigest, and a new view gives the labels of for-each-ref; after Stop a new view gives none", SHELL, async () => {
    const h = hostFor("t097-end");
    const f = linear(h, "l4", 4, 3);
    await withSync("t097-end", async (service) => {
      const r = await approved(service, f.repo);
      const view = async () => {
        const generation = (await service.readWorkspace(r.repositoryId)).result!.generation;
        const v = await opened(service, r.repositoryId, generation, "all");
        const loaded = await load(service, r.repositoryId, v.viewId, { end: true });
        const rows = await allRows(service, r.repositoryId, v.viewId, loaded.result!.rows);
        return { head: v.head, refsDigest: v.refsDigest, labels: rows.flatMap((row) => row.labels.filter((l) => l.kind.startsWith("bisect-")).map((l) => `${row.oid} ${l.kind}`)).toSorted() };
      };
      const oracle = () =>
        gitOut(h, f.repo, ["for-each-ref", "--format=%(objectname) %(refname:lstrip=2)", "refs/bisect/"])
          .split("\n")
          .filter((l) => l !== "")
          .map((l) => `${l.split(" ")[0]} ${KIND[l.split(" ")[1]!.split("-")[0]!]}`)
          .toSorted();
      const mark = async (action: "bisect-start" | "bisect-mark", commit: string, as: "bad" | "good") => (await run(service, { ...r, generation: (await service.readWorkspace(r.repositoryId)).result!.generation }, { action, commit, mark: as })).result!.bisect;
      await mark("bisect-start", f.tip, "bad");
      let s = await mark("bisect-mark", f.root, "good");
      let before = await view();
      for (let i = 0; i < 4 && s.state === "testing"; i++) {
        before = await view();
        s = await mark("bisect-mark", s.head!, f.isBad(h, s.head!) ? "bad" : "good");
      }
      expect({ state: s.state, firstBad: s.firstBad }).toEqual({ state: "result", firstBad: f.firstBad });
      const after = await view();
      // The renderer gets no "References changed" signal here, so the run outcome must open the new view.
      expect({ head: after.head, refsDigest: after.refsDigest }).toEqual({ head: before.head, refsDigest: before.refsDigest });
      expect(after.labels).not.toEqual(before.labels);
      expect(after.labels).toEqual(oracle());
      const stopped = await run(service, { ...r, generation: (await service.readWorkspace(r.repositoryId)).result!.generation }, { action: "bisect-stop", stay: false });
      expect(stopped.state).toBe("succeeded");
      expect({ labels: (await view()).labels, refs: oracle() }).toEqual({ labels: [], refs: [] });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "spec FR-021: openHistory rejects scope bisect as an invalid request", SHELL, async () => {
    const h = hostFor("t050-scope");
    const f = linear(h, "l8", 8, 5);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    await withSync("t050-scope", async (service) => {
      const r = await register(service, f.repo);
      const response = await service.request("openHistory", { scope: "bisect" }, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
      expect({ state: response.state, code: response.code }).toEqual({ state: "rejected", code: "INVALID_REQUEST" });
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
