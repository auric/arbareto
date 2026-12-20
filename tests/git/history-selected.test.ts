// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T018: the `selected` scope of `openHistory` through the in-process service (contract Δ1, plan.md D9, D13; research.md R5).
// Spec FR-050, FR-053, SC-006, SC-012. The oracle is Git's own `rev-list --date-order` over the commits of the selected refs.

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { FIRST_PARENT_COMMITS } from "./history-nav-facts";
import { loadAll, navRepo, openNav, repoBytes, revList, withService } from "./history-nav-harness";
import { git, gitText } from "./history-view-harness";

printOrigin("../../src/git-service/history-view.ts", import.meta.dir);

useFixtureRoot();
const TIMEOUT_MS = 300_000;

describe("the selected scope equals the oracle (SC-006)", () => {
  test(
    "rows, labels of every captured ref, and no HEAD start point",
    async () => {
      const r = navRepo("selected", FIRST_PARENT_COMMITS);
      git(r.repo, ["tag", "v1", r.oid("B")]);
      git(r.repo, ["update-ref", "refs/remotes/origin/feat", r.oid("F1")]);
      const before = repoBytes(r.repo);
      await withService("selected", async (service) => {
        const { repositoryId, generation } = await service.register(r.repo);
        for (const refs of [["refs/heads/feat"], ["refs/tags/v1", "refs/remotes/origin/feat"]]) {
          const opened = await openNav(service, repositoryId, generation, { scope: "selected", refs });
          expect({ state: opened.state, scope: opened.result?.scope, missing: opened.result?.missingRefs }).toEqual({ state: "succeeded", scope: "selected", missing: [] });
          const starts = refs.map((ref) => gitText(r.repo, ["rev-parse", `${ref}^{commit}`]).trim());
          expect(opened.result!.startCount).toBe(new Set(starts).size);
          const rows = await loadAll(service, repositoryId, opened.result!.viewId);
          expect(rows.map((row) => r.label(row.oid))).toEqual(revList(r.repo, ["rev-list", "--date-order"], starts).map(r.label));
          // FR-050: the rows show the labels of every captured ref, the unselected ones included.
          const labels = rows.flatMap((row) => row.labels.map((l: { name: string }) => l.name));
          if (refs.length === 1) expect(labels.sort()).toEqual(["feat", "origin/feat"]);
          else expect(labels.sort()).toEqual(["origin/feat", "v1"]);
        }
      });
      expect(repoBytes(r.repo)).toEqual(before);
    },
    TIMEOUT_MS,
  );

  test(
    "a deleted ref is in missingRefs; all refs missing give startCount 0 and no rows; a tag of a tree gives no start point",
    async () => {
      const r = navRepo("selected-missing", FIRST_PARENT_COMMITS);
      git(r.repo, ["tag", "treetag", "main^{tree}"]);
      await withService("selected-missing", async (service) => {
        const { repositoryId, generation } = await service.register(r.repo);
        const some = await openNav(service, repositoryId, generation, { scope: "selected", refs: ["refs/heads/gone", "refs/heads/feat"] });
        expect({ missing: some.result?.missingRefs, starts: some.result?.startCount }).toEqual({ missing: ["refs/heads/gone"], starts: 1 });
        const none = await openNav(service, repositoryId, generation, { scope: "selected", refs: ["refs/heads/gone", "refs/tags/nosuch"] });
        expect({ missing: none.result?.missingRefs, starts: none.result?.startCount }).toEqual({ missing: ["refs/heads/gone", "refs/tags/nosuch"], starts: 0 });
        expect(await loadAll(service, repositoryId, none.result!.viewId)).toEqual([]);
        const tree = await openNav(service, repositoryId, generation, { scope: "selected", refs: ["refs/tags/treetag"] });
        expect({ missing: tree.result?.missingRefs, starts: tree.result?.startCount }).toEqual({ missing: [], starts: 0 });
      });
    },
    TIMEOUT_MS,
  );

  test(
    "bad items give INVALID_REQUEST before any Git process",
    async () => {
      const r = navRepo("selected-bad", FIRST_PARENT_COMMITS);
      await withService("selected-bad", async (service) => {
        const { repositoryId, generation } = await service.register(r.repo);
        const calls = service.runner.calls.length;
        for (const refs of [[], ["refs/heads/a", "refs/heads/a"], ["refs/notes/x"], ["refs/heads/a\0b"], ["main"], Array.from({ length: 10_001 }, (_, i) => `refs/heads/b${i}`)]) {
          const got = await openNav(service, repositoryId, generation, { scope: "selected", refs });
          expect({ n: refs.length, code: got.code }).toEqual({ n: refs.length, code: "INVALID_REQUEST" });
        }
        expect(service.runner.calls.length).toBe(calls);
      });
    },
    TIMEOUT_MS,
  );
});
