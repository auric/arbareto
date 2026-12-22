// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 016 T015 (SC-004, spec FR-021): direct service requests for every hunk and line action on a comparison read with a non-default view.
// Each refuses with UNSUPPORTED_COMPARISON and reason `view-options`, starts no Git process, and changes no index byte and no working byte.

import { describe, expect, spyOn } from "bun:test";
import type { DiffView } from "../../src/contracts/diff-view";
import * as approvals from "../../src/git-service/approvals";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { approve, withService } from "./hunk-harness";
import { commit, idOf, init, lines, listingOf, put, readOk, review, stage, state, TIMEOUT_MS, viewOf } from "./history-revert-harness";
import { caseTest, type Service } from "./service-harness";

for (const module of ["hunk-publish", "revert", "history-revert", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T015";
// One case per option: a whitespace mode, another context count, the entire file, and word diff.
const VIEWS: DiffView[] = [
  { whitespace: "eol", context: 3, words: false },
  { whitespace: "all", context: 2, words: false },
  { whitespace: "all", context: 20000, words: false },
  { whitespace: "all", context: 3, words: true },
];
const REFUSED = { code: "UNSUPPORTED_COMPARISON", result: { reason: "view-options" } };
const refusal = (r: { code?: string; result?: unknown }) => ({ code: r.code, result: r.result });

function fixture(name: string): string {
  const repo = init(`t015-${name}`);
  commit(repo, { "f.txt": lines(40), "s.txt": lines(40) });
  put(repo, { "s.txt": lines(40, { 5: "staged five", 30: "staged thirty" }) });
  stage(repo, "s.txt");
  put(repo, { "f.txt": lines(40, { 5: "five", 30: "thirty" }) });
  return repo;
}

async function comparisonOf(service: Service, repositoryId: string, path: string, category: string, view: DiffView) {
  const read = await readOk(service, repositoryId);
  const entry = read.entries.find((e) => e.path === path && e.category === category)!;
  const response = await service.request<{ comparisonId: string; hunks: { hunkId: string }[] }>("readComparison", { snapshotId: read.snapshotId, entryId: entry.entryId, view }, { repositoryId, repositoryGeneration: read.generation, selectionId: crypto.randomUUID() });
  expect({ path, view, state: response.state, hunks: response.result!.hunks.length > 0 }).toEqual({ path, view, state: "succeeded", hunks: true });
  return { read, comparisonId: response.result!.comparisonId, hunkId: response.result!.hunks[0]!.hunkId };
}

describe("the service block of hunk and line actions (SC-004)", () => {
  caseTest(
    TASK,
    "applyHunk with and without lines refuses on each non-default view before any Git process",
    [],
    () =>
      withService({ name: "t015-apply" }, async (service) => {
        const repo = fixture("apply");
        const { repositoryId } = await service.register(repo);
        await approve(service, repositoryId);
        for (const view of VIEWS)
          for (const [path, category, direction] of [["f.txt", "unstaged", "stage"], ["s.txt", "staged", "unstage"]] as const) {
            const c = await comparisonOf(service, repositoryId, path, category, view);
            const before = state(repo);
            const calls = service.runner.calls.length;
            const where = { view, path };
            for (const extra of [{}, { lines: [1] }]) {
              const hunk = await service.request("applyHunk", { comparisonId: c.comparisonId, hunkId: c.hunkId, snapshotId: c.read.snapshotId, direction, ...extra }, { repositoryId, repositoryGeneration: c.read.generation });
              expect({ ...where, extra, ...refusal(hunk) }).toEqual({ ...where, extra, ...REFUSED });
            }
            expect({ ...where, calls: service.runner.calls.length - calls }).toEqual({ ...where, calls: 0 });
            expect(state(repo)).toEqual(before);
          }
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "the 008 revert of a hunk and of lines refuses on each non-default view before any Git process",
    [],
    () =>
      withService({ name: "t015-revert" }, async (service) => {
        const repo = fixture("revert");
        const { repositoryId } = await service.register(repo);
        await approve(service, repositoryId);
        for (const view of VIEWS)
          for (const [path, category, direction] of [["f.txt", "unstaged", "stage"], ["s.txt", "staged", "unstage"]] as const) {
            const c = await comparisonOf(service, repositoryId, path, category, view);
            const before = state(repo);
            const calls = service.runner.calls.length;
            const where = { view, path };
            for (const extra of [{}, { lines: [1] }]) {
              const revert = await service.request("reviewWorkbench", { action: "revert-lines", snapshotId: c.read.snapshotId, comparisonId: c.comparisonId, hunkId: c.hunkId, ...extra }, { repositoryId, repositoryGeneration: c.read.generation });
              expect({ ...where, direction, extra, state: revert.state, ...refusal(revert) }).toEqual({ ...where, direction, extra, state: "failed", ...REFUSED });
            }
            expect({ ...where, calls: service.runner.calls.length - calls }).toEqual({ ...where, calls: 0 });
            expect(state(repo)).toEqual(before);
          }
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "the 012 revert and cherry-pick of a hunk and of lines refuse on a History file read with each non-default view before any Git process",
    [],
    () =>
      withService({ name: "t015-history" }, async (service) => {
        const repo = init("t015-history");
        commit(repo, { "f.txt": lines(40) });
        const c = commit(repo, { "f.txt": lines(40, { 5: "five", 30: "thirty" }) });
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c);
        for (const view of VIEWS) {
          const shown = await service.request<{ patchId: string }>("readCommitFile", { changesId: l.changesId, fileId: idOf(l, "f.txt"), view }, { repositoryId: v.repositoryId, repositoryGeneration: v.generation });
          expect({ view, state: shown.state }).toEqual({ view, state: "succeeded" });
          const read = await readOk(service, v.repositoryId);
          const before = state(repo);
          const calls = service.runner.calls.length;
          for (const action of ["history-revert-lines", "history-cherry-pick-lines"])
            for (const extra of [{}, { lines: [1] }]) {
              const r = await review(service, v, { action, changesId: l.changesId, fileId: idOf(l, "f.txt"), patchId: shown.result!.patchId, hunk: 0, ...extra }, read);
              expect({ view, action, extra, state: r.state, ...refusal(r) }).toEqual({ view, action, extra, state: "failed", ...REFUSED });
            }
          expect({ view, calls: service.runner.calls.length - calls }).toEqual({ view, calls: 0 });
          expect(state(repo)).toEqual(before);
        }
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "a read with a non-default view issues no hunk approval, and a refused action accepts and consumes none; the default view issues them",
    [],
    async () => {
      const create = approvals.createApprovals;
      const log: string[] = [];
      const spy = spyOn(approvals, "createApprovals").mockImplementation((now) => {
        const store = create(now);
        return {
          ...store,
          issue: (approval) => ("hunkId" in approval && log.push("issue"), store.issue(approval)),
          accept: (key) => {
            const answer = store.accept(key);
            if (answer.ok) log.push("accept");
            return answer;
          },
          consume: (...args) => (log.push("consume"), store.consume(...args)),
        };
      });
      try {
        await withService({ name: "t015-approvals" }, async (service) => {
          const repo = fixture("approvals");
          const { repositoryId } = await service.register(repo);
          await approve(service, repositoryId);
          log.length = 0;
          for (const view of VIEWS)
            for (const [path, category, direction] of [["f.txt", "unstaged", "stage"], ["s.txt", "staged", "unstage"]] as const) {
              const c = await comparisonOf(service, repositoryId, path, category, view);
              for (const extra of [{}, { lines: [1] }]) {
                const target = { repositoryId, repositoryGeneration: c.read.generation };
                expect(refusal(await service.request("applyHunk", { comparisonId: c.comparisonId, hunkId: c.hunkId, snapshotId: c.read.snapshotId, direction, ...extra }, target))).toEqual(REFUSED);
                expect(refusal(await service.request("reviewWorkbench", { action: "revert-lines", snapshotId: c.read.snapshotId, comparisonId: c.comparisonId, hunkId: c.hunkId, ...extra }, target))).toEqual(REFUSED);
              }
              expect({ view, path, log }).toEqual({ view, path, log: [] });
            }
          await comparisonOf(service, repositoryId, "f.txt", "unstaged", { whitespace: "all", context: 3, words: false });
          expect(new Set(log)).toEqual(new Set(["issue"]));
        });
      } finally {
        spy.mockRestore();
      }
    },
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "the default view keeps the actions: a default comparison of the same file still reviews a revert of lines",
    [],
    () =>
      withService({ name: "t015-default" }, async (service) => {
        const repo = fixture("default");
        const { repositoryId } = await service.register(repo);
        await approve(service, repositoryId);
        const c = await comparisonOf(service, repositoryId, "f.txt", "unstaged", { whitespace: "all", context: 3, words: false });
        const revert = await service.request("reviewWorkbench", { action: "revert-lines", snapshotId: c.read.snapshotId, comparisonId: c.comparisonId, hunkId: c.hunkId }, { repositoryId, repositoryGeneration: c.read.generation });
        expect({ state: revert.state, code: revert.code }).toEqual({ state: "succeeded", code: undefined });
      }),
    TIMEOUT_MS,
  );
});
