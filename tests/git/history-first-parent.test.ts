// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T017: the first-parent view through the in-process service (contract Δ1, Δ2; plan.md D8, D13; research.md R2).
// Spec FR-040 to FR-043, SC-005, SC-012. The oracle is Git's own `rev-list --first-parent --date-order --parents`; each edge is the first parent.

import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { HistoryTopology } from "../../src/git-service/history-topology";
import { printOrigin } from "../origin";
import { FIXTURE_ROOT, useFixtureRoot } from "./fixture-root";
import { startPoints } from "./history-fixtures";
import { FIRST_PARENT_COMMITS, type NavCommit } from "./history-nav-facts";
import { filterAll, loadAll, navRepo, openNav, repoBytes, revList, searchNav, withService } from "./history-nav-harness";
import { filterOracle, fold, git, gitPath, gitText, hiddenStashParents, type OracleRow } from "./history-view-harness";

printOrigin("../../src/git-service/history-topology.ts", import.meta.dir);
printOrigin("../../src/git-service/history-view.ts", import.meta.dir);

useFixtureRoot();
const TIMEOUT_MS = 300_000;

// Two merges on main, a side branch that is also a start point, and a merge whose second parent is newer than the merge.
const COMMITS: readonly NavCommit[] = [
  ...FIRST_PARENT_COMMITS,
  { mark: 6, ref: "refs/heads/topic", label: "T1", time: 2_600, from: 2, message: "topic fix" },
  { mark: 7, label: "M2", time: 5_000, from: 4, merge: [6], message: "merge topic" },
  { mark: 8, label: "C", time: 6_000, from: 7, message: "fix on main" },
];

// Plan.md D13 oracle: `rev-list --first-parent --date-order --parents` over `starts`. `first` keeps only the first parent.
function fpOracle(repo: string, starts: readonly string[], first: boolean): OracleRow[] {
  return revList(repo, ["rev-list", "--parents", "--date-order", "--first-parent"], starts).map((l) => {
    const [oid, ...parents] = l.split(" ");
    return { oid: oid!, parents: first ? parents.slice(0, 1) : parents };
  });
}

describe("topology in first-parent mode (research.md R2)", () => {
  const A = "a".repeat(40);
  const B = "b".repeat(40);
  const F = "f".repeat(40);
  const M = "c".repeat(40);
  const feed = (t: HistoryTopology, lines: string[]) => t.push(new TextEncoder().encode(lines.map((l) => `${l}\n`).join("")));

  test("a side parent stays out of the pending set and the graph, and keeps its place in rawParents", () => {
    const t = new HistoryTopology("sha1", true);
    expect(feed(t, [`${M} ${B} ${F}`, `${B} ${A}`, A])).toBeNull();
    expect(t.end()).toBeNull();
    expect({ graph: t.parents(0), raw: t.rawParents(0), children: t.childRows(1) }).toEqual({ graph: [B], raw: [B, F], children: [0] });
  });

  test("a side parent that is an earlier or a later row is no malformed output", () => {
    const before = new HistoryTopology("sha1", true);
    expect(feed(before, [F, `${M} ${B} ${F}`, B])).toBeNull();
    expect(before.end()).toBeNull();
    const after = new HistoryTopology("sha1", true);
    expect(feed(after, [`${M} ${B} ${F}`, F, B])).toBeNull();
    expect(after.end()).toBeNull();
  });

  test("the full topology refuses a merge whose second parent never shows", () => {
    const t = new HistoryTopology("sha1");
    expect(feed(t, [`${M} ${B} ${F}`, B])).toBeNull();
    expect(t.end()).toEqual({ code: "MALFORMED_GIT_OUTPUT" });
  });

  test("a re-read step compares the full parent list", () => {
    const t = new HistoryTopology("sha1", true);
    feed(t, [`${M} ${B} ${F}`, B]);
    t.end();
    t.beginStep();
    expect(feed(t, [`${M} ${B} ${A}`])).toEqual({ code: "HISTORY_CHANGED", reason: "order" });
  });
});

describe("the first-parent view equals the oracle (SC-005)", () => {
  for (const scope of ["all", "current", "selected"] as const) {
    test(
      `scope ${scope}: rows, edges, and full parents`,
      async () => {
        const r = navRepo(`fp-${scope}`, COMMITS);
        const before = repoBytes(r.repo);
        const head = gitText(r.repo, ["rev-parse", "HEAD"]).trim();
        const starts = scope === "all" ? startPoints(gitPath(), FIXTURE_ROOT, r.repo) : scope === "current" ? [head] : [r.oid("F2")];
        const payload = scope === "selected" ? { scope, refs: ["refs/heads/feat"], firstParent: true } : { scope, firstParent: true };
        await withService(`fp-${scope}`, async (service) => {
          const { repositoryId, generation } = await service.register(r.repo);
          const opened = await openNav(service, repositoryId, generation, payload);
          expect({ state: opened.state, firstParent: opened.result?.firstParent }).toEqual({ state: "succeeded", firstParent: true });
          const rows = await loadAll(service, repositoryId, opened.result!.viewId);
          const full = fpOracle(r.repo, starts, false);
          expect(rows.map((row) => r.label(row.oid))).toEqual(full.map((row) => r.label(row.oid)));
          // Row reads give every parent (FR-042); the cells follow the first parent only.
          expect(rows.map((row) => row.parents)).toEqual(full.map((row) => row.parents));
          expect(rows.map((row) => row.cell)).toEqual(fold(fpOracle(r.repo, starts, true)));
        });
        expect(repoBytes(r.repo)).toEqual(before);
      },
      TIMEOUT_MS,
    );
  }

  test(
    "details keep every parent; a search runs with --first-parent and joins along first parents",
    async () => {
      const r = navRepo("fp-search", COMMITS);
      const starts = startPoints(gitPath(), FIXTURE_ROOT, r.repo);
      await withService("fp-search", async (service) => {
        const { repositoryId, generation } = await service.register(r.repo);
        const opened = await openNav(service, repositoryId, generation, { scope: "all", firstParent: true });
        const viewId = opened.result!.viewId;
        await loadAll(service, repositoryId, viewId);
        const details = await service.request<{ rows: { parents: string[] }[] }>("readHistoryRows", { viewId, mode: "full", at: { oid: r.oid("M2") }, count: 1, text: "details" }, { repositoryId });
        expect(details.result!.rows[0]!.parents).toEqual([r.oid("M"), r.oid("T1")]);
        const { searchId, response } = await searchNav(service, repositoryId, { viewId, text: "fix" });
        expect(response.state).toBe("succeeded");
        const matches = new Set(revList(r.repo, ["-c", "i18n.logOutputEncoding=UTF-8", "rev-list", "--date-order", "--first-parent", "--fixed-strings", "--regexp-ignore-case", "--grep=fix"], starts));
        const want = filterOracle(fpOracle(r.repo, starts, true), matches, new Set());
        const got = await filterAll(service, repositoryId, viewId, searchId, response.result!.matches!);
        expect(got.map((row) => r.label(row.oid))).toEqual(want.oids.map(r.label));
        expect(got.map((row) => row.cell)).toEqual(want.cells);
        const search = service.runner.calls.filter((c) => c.arguments.some((a) => a === "--grep=fix") && !c.arguments.some((a) => a.startsWith("--git-dir=")));
        expect(search.at(-1)!.arguments.includes("--first-parent")).toBe(true);
      });
    },
    TIMEOUT_MS,
  );
});

describe("stash and merge-only histories", () => {
  test(
    "the 015 stash fixture shows no index or untracked commit",
    async () => {
      const r = navRepo("fp-stash", COMMITS);
      git(r.repo, ["config", "user.name", "A"]);
      git(r.repo, ["config", "user.email", "a@x"]);
      writeFileSync(`${r.repo}/tracked.txt`, "x\n");
      git(r.repo, ["add", "tracked.txt"]);
      writeFileSync(`${r.repo}/loose.txt`, "y\n");
      git(r.repo, ["stash", "push", "-q", "--include-untracked"]);
      const hidden = hiddenStashParents(r.repo);
      expect(hidden.length).toBe(2);
      await withService("fp-stash", async (service) => {
        const { repositoryId, generation } = await service.register(r.repo);
        const opened = await openNav(service, repositoryId, generation, { scope: "all", firstParent: true });
        const rows = await loadAll(service, repositoryId, opened.result!.viewId);
        expect(rows.filter((row) => hidden.includes(row.oid))).toEqual([]);
        const stash = gitText(r.repo, ["rev-parse", "refs/stash"]).trim();
        expect(rows.find((row) => row.oid === stash)?.parents.length).toBe(3);
      });
    },
    TIMEOUT_MS,
  );

  test(
    "a history of only merges",
    async () => {
      const commits: NavCommit[] = [{ mark: 1, label: "root", time: 100 }];
      for (let i = 0; i < 6; i++) {
        commits.push({ mark: 10 + i, ref: `refs/heads/s${i}`, label: `s${i}`, time: 200 + i * 10, from: i === 0 ? 1 : 20 + i - 1 });
        commits.push({ mark: 20 + i, label: `m${i}`, time: 205 + i * 10, from: i === 0 ? 1 : 20 + i - 1, merge: [10 + i] });
      }
      const r = navRepo("fp-merges", commits);
      const head = gitText(r.repo, ["rev-parse", "HEAD"]).trim();
      await withService("fp-merges", async (service) => {
        const { repositoryId, generation } = await service.register(r.repo);
        const opened = await openNav(service, repositoryId, generation, { scope: "current", firstParent: true });
        const rows = await loadAll(service, repositoryId, opened.result!.viewId);
        expect(rows.map((row) => r.label(row.oid))).toEqual(fpOracle(r.repo, [head], false).map((row) => r.label(row.oid)));
        expect(rows.slice(0, -1).every((row) => row.parents.length === 2)).toBe(true);
      });
    },
    TIMEOUT_MS,
  );
});
