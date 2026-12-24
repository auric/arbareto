// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T019: `findHistoryRow` through the in-process service (contract Δ5, plan.md D10, D13; research.md R6).
// Spec FR-061 to FR-065, SC-007. The oracle is a reference function over the subjects that `git log --format=%s` gives for the loaded rows.

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { FIND_ROWS as ROWS, findCommits, findNav, loadAll, navRepo, openNav, reference, searchNav, SUBJECT_ARGS, subjectsOf, withService } from "./history-nav-harness";
import { git } from "./history-view-harness";
import type { Service } from "./service-harness";

printOrigin("../../src/git-service/history-view.ts", import.meta.dir);

useFixtureRoot();
const TIMEOUT_MS = 600_000;

const subjects = (repo: string) => subjectsOf(git(repo, SUBJECT_ARGS));

let fixture: ReturnType<typeof navRepo> | null = null;
const repo = () => (fixture ??= navRepo("find", findCommits()));

describe("findHistoryRow equals the reference function (SC-007)", () => {
  test(
    "down, up, wrap, no match, invalid UTF-8, ẞ against ß and SS, and a row above the object bound",
    async () => {
      const r = repo();
      const list = subjects(r.repo).map((s) => (s.startsWith("huge ") ? null : s));
      expect(list.length).toBe(ROWS);
      await withService("find", async (service) => {
        const { repositoryId, generation } = await service.register(r.repo);
        const opened = await openNav(service, repositoryId, generation, { scope: "current" });
        const viewId = opened.result!.viewId;
        await loadAll(service, repositoryId, viewId);
        const cases: [number, string, "down" | "up"][] = [
          [0, "beta", "down"],
          [0, "BETA 9", "down"],
          [5000, "gamma", "up"],
          [5000, "delta", "down"],
          [ROWS - 5, "wrapme", "down"],
          [10, "wrapme", "up"],
          [ROWS - 11, "wrapme", "down"],
          [0, "nothing starts so", "down"],
          [0, "��ab", "down"],
          [0, "ẞ", "down"],
          [0, "ss", "down"],
          [0, "huge", "down"],
        ];
        for (const [from, prefix, direction] of cases) {
          const got = await findNav(service, repositoryId, { viewId, mode: "full", prefix, from, direction });
          expect({ prefix, from, direction, state: got.state, result: got.result }).toEqual({ prefix, from, direction, state: "succeeded", result: reference(list, from, prefix, direction) });
        }
        const sharp = await findNav(service, repositoryId, { viewId, mode: "full", prefix: "ẞ", from: 0, direction: "down" });
        expect(sharp.result).toEqual({ target: "found", row: ROWS - 1 - 30, wrapped: false });
        // `from` must be below the loaded row count.
        const outside = await findNav(service, repositoryId, { viewId, mode: "full", prefix: "a", from: ROWS, direction: "down" });
        expect(outside.code).toBe("INVALID_REQUEST");
      });
    },
    TIMEOUT_MS,
  );

  test(
    "filter mode and an incomplete view",
    async () => {
      const r = repo();
      const list = subjects(r.repo).map((s) => (s.startsWith("huge ") ? null : s));
      await withService("find-modes", async (service) => {
        const { repositoryId, generation } = await service.register(r.repo);
        const opened = await openNav(service, repositoryId, generation, { scope: "current" });
        const viewId = opened.result!.viewId;
        const first = await service.request<{ rows: number; complete: boolean }>("loadHistory", { viewId, need: { row: 100 } }, { repositoryId });
        expect(first.result!.complete).toBe(false);
        const partial = await findNav(service, repositoryId, { viewId, mode: "full", prefix: "nothing starts so", from: 0, direction: "down" });
        expect(partial.result).toEqual({ target: "none", searched: first.result!.rows, complete: false });
        const { searchId, response } = await searchNav(service, repositoryId, { viewId, text: "alpha" });
        expect(response.state).toBe("succeeded");
        const matched = list.filter((s): s is string => s !== null && s.toLowerCase().includes("alpha"));
        expect(response.result!.matches).toBe(matched.length);
        for (const [from, prefix, direction] of [[0, "alpha 1", "down"], [3, "alpha 2", "up"], [matched.length - 1, "alpha 5", "down"]] as const) {
          const got = await findNav(service, repositoryId, { viewId, mode: "filter", searchId, prefix, from, direction });
          expect({ prefix, result: got.result }).toEqual({ prefix, result: reference(matched, from, prefix, direction) });
        }
      });
    },
    TIMEOUT_MS,
  );
});

describe("Cancel (FR-065)", () => {
  async function started(service: Service, repositoryId: string, viewId: string): Promise<{ request: string; operationId: string }> {
    const request = service.send("findHistoryRow", { viewId, mode: "full", prefix: "nothing starts so", from: 0, direction: "down" }, { repositoryId });
    return { request, operationId: await service.operationId(request) };
  }

  test(
    "Cancel ends a find within one second; a newer find cancels the older one",
    async () => {
      const r = repo();
      await withService("find-cancel", async (service) => {
        const { repositoryId, generation } = await service.register(r.repo);
        const opened = await openNav(service, repositoryId, generation, { scope: "current" });
        const viewId = opened.result!.viewId;
        await loadAll(service, repositoryId, viewId);
        const one = await started(service, repositoryId, viewId);
        const at = performance.now();
        await service.cancel(one.operationId);
        const ended = await service.response(one.request);
        expect({ state: ended.state, fast: performance.now() - at < 1_000 }).toEqual({ state: "canceled", fast: true });
        const older = await started(service, repositoryId, viewId);
        const newer = await started(service, repositoryId, viewId);
        expect((await service.response(older.request)).state).toBe("canceled");
        expect((await service.response(newer.request)).state).toBe("succeeded");
      });
    },
    TIMEOUT_MS,
  );
});
