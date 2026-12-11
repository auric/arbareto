// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T026 and T059: Continue and Skip of a rebase (plan.md D8 Continue and Skip table, D9), and the Edit-stop staging of plan.md D10.

import { describe, expect } from "bun:test";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { applyHunk, blobOf, compare, git, gitText, outcome, readOk, selectHunks, SUCCEEDED, withService } from "./hunk-harness";
import { commitsAfter, ownRebase, startRebase, twin, type Row } from "./rebase-oracle";
import { caseTest, type RegistrationResult, type Service, type ServiceResponse } from "./service-harness";
import { reviewed, reviewSync, sendSync } from "./sync-harness";

for (const module of ["interactive-rebase", "rebase-state", "sync-review", "sync-integrate", "file-publish", "hunk-publish", "commit-review"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);

useFixtureRoot();

const TASK = "T026";
const SHELL = ["shell-double"] as const;
const TIMEOUT_MS = 180_000;
const files = (names: string[]) => names.map((n) => ({ file: `${n}.txt`, text: `${n}\n`, message: `${n}\n` }));
const unavailable = (reason: string) => ({ state: "failed", code: "SYNC_UNAVAILABLE", result: { reason } });
const refusal = (r: { state: string; code?: string; result?: unknown }) => ({ state: r.state, code: r.code, result: r.result });

async function target(service: Service, repo: string): Promise<RegistrationResult> {
  const r = await service.register(repo);
  return { ...r, generation: (await readOk(service, r.repositoryId)).generation };
}
async function act(service: Service, repo: string, action: "continue" | "skip"): Promise<ServiceResponse<Record<string, unknown>>> {
  const r = await target(service, repo);
  return service.response<Record<string, unknown>>(sendSync(service, r, (await reviewed(service, r, { action })).syncReviewToken));
}
const rebasing = (repo: string) => existsSync(gitText(repo, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-merge"]).trim());
const tip = (repo: string) => gitText(repo, ["rev-parse", "refs/heads/main"]).trim();
const stopOf = (started: Awaited<ReturnType<typeof startRebase>>) => (started.run?.result as { outcome: string; rebase: { kind: string } }).rebase?.kind;

describe("Continue and Skip of a rebase (plan.md D9)", () => {
  caseTest(TASK, "Continue refuses unstaged-changes at an own conflict stop and at a foreign Edit stop (FR-044)", SHELL, () =>
    withService({ name: "f023-unstaged" }, async (service) => {
      const t = twin("unstaged", [{ file: "x.txt", text: "x\n", message: "x\n" }, { file: "f.txt", text: "one\n", message: "one\n" }, { file: "f.txt", text: "two\n", message: "two\n" }]);
      const [x, one, two] = t.ids as [string, string, string];
      const started = await startRebase(service, t.app, t.base, [{ oid: x, action: "pick" }, { oid: two, action: "pick" }, { oid: one, action: "pick" }]);
      expect(stopOf(started)).toBe("conflict");
      writeFileSync(join(t.app, "f.txt"), "two\n");
      git(t.app, ["add", "--", "f.txt"]);
      writeFileSync(join(t.app, "x.txt"), "unstaged\n");
      expect(refusal(await reviewSync(service, await target(service, t.app), { action: "continue" }))).toEqual(unavailable("unstaged-changes"));

      // Git's own `rebase -i` writes no Arbareto marker, so this stop is foreign.
      ownRebase(t.own, t.base, [{ oid: x, action: "pick" }, { oid: one, action: "edit" }, { oid: two, action: "pick" }]);
      expect(rebasing(t.own)).toBe(true);
      writeFileSync(join(t.own, "x.txt"), "unstaged\n");
      expect(refusal(await reviewSync(service, await target(service, t.own), { action: "continue" }))).toEqual(unavailable("unstaged-changes"));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "Continue after a conflict at a Reword delivers the prepared message (FR-033, FR-044)", SHELL, () =>
    withService({ name: "f023-reword-conflict" }, async (service) => {
      const t = twin("reword-conflict", [{ file: "f.txt", text: "x\n", message: "x\n" }, { file: "f.txt", text: "y\n", message: "y\n" }]);
      const [x, y] = t.ids as [string, string];
      const started = await startRebase(service, t.app, t.base, [{ oid: x, action: "drop" }, { oid: y, action: "reword" }], [{ oid: y, text: "Y prepared\n\nbody\n" }]);
      expect(stopOf(started)).toBe("conflict");
      writeFileSync(join(t.app, "f.txt"), "y\n");
      git(t.app, ["add", "--", "f.txt"]);
      expect((await act(service, t.app, "continue")).state).toBe("succeeded");
      expect(rebasing(t.app)).toBe(false);
      expect(gitText(t.app, ["log", "-1", "--format=%B"])).toBe("Y prepared\n\nbody\n\n");
      expect(gitText(t.app, ["rev-list", "--count", `${t.base}..HEAD`]).trim()).toBe("1");
      expect(readdirSync(service.runner.rebasePlans)).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "Skip at a conflict runs with the plan, so a later Reword gets its prepared message (FR-044)", SHELL, () =>
    withService({ name: "f023-skip-plan" }, async (service) => {
      const t = twin("skip-plan", [{ file: "f.txt", text: "x\n", message: "x\n" }, { file: "f.txt", text: "y\n", message: "y\n" }, { file: "c.txt", text: "c\n", message: "c\n" }]);
      const [x, y, c] = t.ids as [string, string, string];
      const started = await startRebase(service, t.app, t.base, [{ oid: x, action: "drop" }, { oid: y, action: "pick" }, { oid: c, action: "reword" }], [{ oid: c, text: "C prepared\n" }]);
      expect(stopOf(started)).toBe("conflict");
      expect((await act(service, t.app, "skip")).state).toBe("succeeded");
      expect(rebasing(t.app)).toBe(false);
      expect(gitText(t.app, ["log", "--format=%s", `${t.base}..HEAD`]).trim()).toBe("C prepared");
      expect(existsSync(join(t.app, "f.txt"))).toBe(false);
      expect(readdirSync(service.runner.rebasePlans)).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "Continue with a staged change amends the stopped commit, keeps its message, and equals Git's own Continue", SHELL, () =>
    withService({ name: "f023-amend" }, async (service) => {
      const t = twin("amend", files(["a", "b", "c"]));
      const [a, b, c] = t.ids as [string, string, string];
      const rows: Row[] = [{ oid: a, action: "pick" }, { oid: b, action: "edit" }, { oid: c, action: "pick" }];
      expect(stopOf(await startRebase(service, t.app, t.base, rows))).toBe("edit");
      ownRebase(t.own, t.base, rows);
      for (const repo of [t.app, t.own]) {
        writeFileSync(join(repo, "b.txt"), "b changed\n");
        git(repo, ["add", "--", "b.txt"]);
      }
      expect((await act(service, t.app, "continue")).state).toBe("succeeded");
      git(t.own, ["rebase", "--continue"], { env: { GIT_EDITOR: ":" } });
      expect(rebasing(t.app)).toBe(false);
      expect(gitText(t.app, ["log", "-1", "--format=%B", "HEAD~1"])).toBe("b\n\n");
      expect(commitsAfter(t.app, t.base)).toEqual(commitsAfter(t.own, t.base));
    }),
    TIMEOUT_MS,
  );
});

describe("Edit-stop staging (plan.md D10, FR-043)", () => {
  caseTest(TASK, "at an Edit stop, file, hunk, and line staging work, and Commit and Amend refuse OPERATION_IN_PROGRESS", SHELL, () =>
    withService({ name: "f023-edit-stage" }, async (service) => {
      const t = twin("edit-stage", files(["a", "b", "c", "d"]));
      const [a, b, c, d] = t.ids as [string, string, string, string];
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "pick" }, { oid: b, action: "pick" }, { oid: c, action: "edit" }, { oid: d, action: "pick" }]))).toBe("edit");
      writeFileSync(join(t.app, "a.txt"), "a\nA2\n");
      writeFileSync(join(t.app, "b.txt"), "b\nB2\n");
      writeFileSync(join(t.app, "c.txt"), "c\nC2\nC3\n");
      const { repositoryId } = await service.register(t.app);
      const hash = (text: string) => gitText(t.app, ["hash-object", "--stdin"], { input: Buffer.from(text) }).trim();

      const file = await compare(service, repositoryId, "a.txt", "unstaged");
      expect(outcome(await service.request("applyFile", { comparisonId: file.comparisonId, snapshotId: file.read.snapshotId, direction: "stage" }, { repositoryId, repositoryGeneration: file.read.generation }))).toEqual(SUCCEEDED);
      expect(blobOf(t.app, "a.txt")).toBe(hash("a\nA2\n"));

      const hunk = await selectHunks(service, repositoryId, "b.txt", "unstaged");
      expect(outcome(await applyHunk(service, repositoryId, hunk, hunk.hunkIds[0]!, "stage"))).toEqual(SUCCEEDED);
      expect(blobOf(t.app, "b.txt")).toBe(hash("b\nB2\n"));

      const lines = await selectHunks(service, repositoryId, "c.txt", "unstaged");
      expect(outcome(await applyHunk(service, repositoryId, lines, lines.hunkIds[0]!, "stage", { lines: [2] }))).toEqual(SUCCEEDED);
      expect(blobOf(t.app, "c.txt")).toBe(hash("c\nC2\n"));

      for (const amend of [false, true]) {
        const read = await readOk(service, repositoryId);
        const response = await service.request("reviewCommit", { snapshotId: read.snapshotId, ...(amend ? { amend: true } : {}) }, { repositoryId, repositoryGeneration: read.generation });
        expect({ amend, ...refusal(response) }).toEqual({ amend, state: "failed", code: "OPERATION_IN_PROGRESS", result: undefined });
      }
    }),
    TIMEOUT_MS,
  );

  // Plan.md D10: the kind is part of the staging bound. Without `rebase-merge/amend`, the D8 kind is `stopped`.
  caseTest(TASK, "a kind change between the selection and the stage gives STALE_SELECTION", SHELL, () =>
    withService({ name: "f023-edit-kind" }, async (service) => {
      const t = twin("edit-kind", files(["a", "b", "c"]));
      const [a, b, c] = t.ids as [string, string, string];
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "pick" }, { oid: b, action: "edit" }, { oid: c, action: "pick" }]))).toBe("edit");
      writeFileSync(join(t.app, "a.txt"), "a\nA2\n");
      const { repositoryId } = await service.register(t.app);
      const hunk = await selectHunks(service, repositoryId, "a.txt", "unstaged");
      rmSync(join(gitText(t.app, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-merge"]).trim(), "amend"));
      const before = blobOf(t.app, "a.txt");
      expect(outcome(await applyHunk(service, repositoryId, hunk, hunk.hunkIds[0]!, "stage"))).toEqual({ state: "failed", code: "STALE_SELECTION" });
      expect(blobOf(t.app, "a.txt")).toBe(before);
    }),
    TIMEOUT_MS,
  );
});

describe("Continue and Skip outcomes of an own rebase (plan.md D8, T059)", () => {
  caseTest("T059", "Continue at an Edit stop without a change and with only Pick rows after it gives unchanged", SHELL, () =>
    withService({ name: "f023-unchanged" }, async (service) => {
      const t = twin("unchanged", files(["a", "b", "c"]));
      const [a, b, c] = t.ids as [string, string, string];
      const old = tip(t.app);
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "pick" }, { oid: b, action: "edit" }, { oid: c, action: "pick" }]))).toBe("edit");
      const done = await act(service, t.app, "continue");
      expect({ state: done.state, outcome: done.result?.outcome, tip: done.result?.tip }).toEqual({ state: "succeeded", outcome: "unchanged", tip: old });
      expect(tip(t.app)).toBe(old);
    }),
    TIMEOUT_MS,
  );

  caseTest("T059", "Continue that ends the rebase gives done with the plan old tip and the new ref value", SHELL, () =>
    withService({ name: "f023-done" }, async (service) => {
      const t = twin("done", files(["a", "b", "c"]));
      const [a, b, c] = t.ids as [string, string, string];
      const old = tip(t.app);
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: b, action: "pick" }, { oid: a, action: "edit" }, { oid: c, action: "pick" }]))).toBe("edit");
      const done = await act(service, t.app, "continue");
      expect({ state: done.state, outcome: done.result?.outcome, oldTip: done.result?.oldTip, newTip: done.result?.newTip }).toEqual({ state: "succeeded", outcome: "done", oldTip: old, newTip: tip(t.app) });
      expect(tip(t.app)).not.toBe(old);
    }),
    TIMEOUT_MS,
  );

  caseTest("T059", "Skip that ends the rebase gives done with the plan old tip", SHELL, () =>
    withService({ name: "f023-skip-done" }, async (service) => {
      const t = twin("skip-done", [{ file: "f.txt", text: "x\n", message: "x\n" }, { file: "f.txt", text: "y\n", message: "y\n" }, { file: "c.txt", text: "c\n", message: "c\n" }]);
      const [x, y, c] = t.ids as [string, string, string];
      const old = tip(t.app);
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: x, action: "drop" }, { oid: y, action: "pick" }, { oid: c, action: "pick" }]))).toBe("conflict");
      const done = await act(service, t.app, "skip");
      expect({ state: done.state, outcome: done.result?.outcome, oldTip: done.result?.oldTip, newTip: done.result?.newTip }).toEqual({ state: "succeeded", outcome: "done", oldTip: old, newTip: tip(t.app) });
    }),
    TIMEOUT_MS,
  );

  caseTest("T059", "Continue that stops again gives stopped with the stop facts", SHELL, () =>
    withService({ name: "f023-stop-again" }, async (service) => {
      const t = twin("stop-again", files(["a", "b", "c"]));
      const [a, b, c] = t.ids as [string, string, string];
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "edit" }, { oid: b, action: "edit" }, { oid: c, action: "pick" }]))).toBe("edit");
      const again = await act(service, t.app, "continue");
      const result = again.result as { outcome?: string; rebase?: unknown };
      expect({ outcome: result.outcome, rebase: result.rebase }).toEqual({ outcome: "stopped", rebase: { kind: "edit", stopped: { oid: b, title: "b" }, step: { n: 2, m: 3 }, own: true, planPresent: true } });
    }),
    TIMEOUT_MS,
  );
});
