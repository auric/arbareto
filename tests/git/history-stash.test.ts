// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T036 (SC-006): History rows of a stash entry through the in-process service (plan.md D9, spec FR-026, FR-027, 002 FR-047).
// The oracle decides a shown commit from the plain `rev-list` of the other starts. It shares no code with `history-view.ts`.

import { describe, expect } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { allRows, fold, git, gitPath, gitText, load, opened, oracle, search, type OracleRow, type ViewRow } from "./history-view-harness";
import { caseTest, openService, type Service } from "./service-harness";

printOrigin("../../src/git-service/history-view.ts", import.meta.dir);
printOrigin("../../src/git-service/history-topology.ts", import.meta.dir);
printOrigin("../../src/git-service/history-search.ts", import.meta.dir);

const TASK = "T036";
const SHELL = ["shell-double"] as const;
const TIMEOUT_MS = 300_000;

useFixtureRoot();

async function withService(name: string, body: (service: Service) => Promise<void>): Promise<void> {
  const service = await openService({ git: gitPath(), name, watchHints: false });
  try {
    await body(service);
  } finally {
    await service.dispose();
  }
}

interface Stashed {
  repo: string;
  root: string;
  h: string;
  w: string;
  i: string;
  u: string;
}

// main: R, H. One entry from `git stash push -u`: W with parents H, I, and U (git-stash(1) "DISCUSSION").
async function stashRepo(name: string): Promise<Stashed> {
  const repo = fixtureDir(`${name}/repo`);
  git(repo, ["init", "-q", "-b", "main"]);
  await Bun.write(join(repo, "f.txt"), "1\n");
  git(repo, ["add", "f.txt"]);
  git(repo, ["commit", "-q", "--no-verify", "-m", "R"]);
  const root = gitText(repo, ["rev-parse", "HEAD"]).trim();
  await Bun.write(join(repo, "f.txt"), "2\n");
  git(repo, ["commit", "-q", "--no-verify", "-am", "H"]);
  await Bun.write(join(repo, "f.txt"), "staged\n");
  git(repo, ["add", "f.txt"]);
  await Bun.write(join(repo, "f.txt"), "working\n");
  await Bun.write(join(repo, "u.txt"), "untracked\n");
  git(repo, ["stash", "push", "-q", "-u", "-m", "entry"]);
  const [w, h, i, u] = gitText(repo, ["rev-list", "--parents", "-n", "1", "refs/stash"]).trim().split(" ") as [string, string, string, string];
  expect(gitText(repo, ["rev-parse", "HEAD"]).trim()).toBe(h);
  return { repo, root, h, w, i, u };
}

// The starts of every ref but `refs/stash`, and HEAD.
function otherStarts(repo: string): string[] {
  const refs = gitText(repo, ["for-each-ref", "--format=%(refname)%00%(objectname)%00%(*objectname)", "refs/heads", "refs/remotes", "refs/tags"])
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => l.split("\0"))
    .map(([, oid, peeled]) => (peeled === "" ? oid! : peeled!));
  return [...refs, gitText(repo, ["rev-parse", "HEAD"]).trim()];
}

// The FR-026 rows: the view order without parents 2 and 3 of W that no other start reaches. W keeps its real parents.
function expected(s: Stashed): { rows: OracleRow[]; hidden: string[]; cellsOf: OracleRow[] } {
  const reached = new Set(gitText(s.repo, ["rev-list", ...otherStarts(s.repo), "--"]).split("\n"));
  const hidden = [s.i, s.u].filter((c) => !reached.has(c));
  const all = oracle(s.repo);
  const rows = all.filter((r) => !hidden.includes(r.oid));
  // The layout uses the parents without the hidden commits (plan.md D9 step 5).
  const cellsOf = rows.map((r) => (r.oid === s.w ? { oid: r.oid, parents: r.parents.filter((p) => !hidden.includes(p)) } : r));
  return { rows, hidden, cellsOf };
}

async function viewRows(service: Service, repo: string, scope: "all" | "current" = "all"): Promise<{ rows: ViewRow[]; viewId: string; repositoryId: string; generation: number }> {
  const { repositoryId, generation } = await service.register(repo);
  const view = await opened(service, repositoryId, generation, scope);
  const loaded = await load(service, repositoryId, view.viewId, { end: true });
  expect({ state: loaded.state, code: loaded.code }).toEqual({ state: "succeeded", code: undefined });
  return { rows: await allRows(service, repositoryId, view.viewId, loaded.result!.rows), viewId: view.viewId, repositoryId, generation };
}

const isParentsRead = (call: { arguments: readonly string[] }) => call.arguments.includes("rev-list") && call.arguments.includes("--parents") && call.arguments.includes("-n") && !call.arguments.includes("--stdin");
const isReachRead = (call: { arguments: readonly string[] }) => call.arguments.includes("rev-list") && call.arguments.includes("--topo-order");

// SC-006 for one fixture state: the rows, W with its label and real parents, and each cell.
async function expectRows(service: Service, s: Stashed, hidden: string[]): Promise<ViewRow[]> {
  const want = expected(s);
  expect(want.hidden.sort()).toEqual(hidden.sort());
  const { rows } = await viewRows(service, s.repo);
  expect(rows.map((r) => ({ oid: r.oid, parents: r.parents }))).toEqual(want.rows);
  const w = rows.find((r) => r.oid === s.w)!;
  expect(w.labels).toContainEqual({ kind: "stash", name: "stash", invalidUtf8: false });
  expect(w.parents).toEqual([s.h, s.i, s.u]);
  const cells = fold(want.cellsOf);
  expect(rows.filter((r, k) => !Bun.deepEquals(r.cell, cells[k], true)).map((r) => r.index)).toEqual([]);
  return rows;
}

describe("SC-006: stash rows in scope all (FR-026, FR-027)", () => {
  caseTest(
    TASK,
    "only main at H: the W row keeps its label and real parents, I and U show no row, and the reads add at most 3 processes",
    SHELL,
    () =>
      withService("t036-plain", async (service) => {
        const s = await stashRepo("t036-plain");
        await expectRows(service, s, [s.i, s.u]);
        expect(service.runner.calls.filter(isParentsRead).length).toBe(1);
        expect(service.runner.calls.filter(isReachRead).length).toBe(2);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "a branch at W shows I and U",
    SHELL,
    () =>
      withService("t036-at-w", async (service) => {
        const s = await stashRepo("t036-at-w");
        git(s.repo, ["branch", "at-w", s.w]);
        await expectRows(service, s, []);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "a branch at I shows I, and U stays hidden",
    SHELL,
    () =>
      withService("t036-at-i", async (service) => {
        const s = await stashRepo("t036-at-i");
        git(s.repo, ["branch", "at-i", s.i]);
        await expectRows(service, s, [s.u]);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "a branch at a child of I shows I, and U stays hidden",
    SHELL,
    () =>
      withService("t036-child", async (service) => {
        const s = await stashRepo("t036-child");
        const child = gitText(s.repo, ["commit-tree", "-p", s.i, "-m", "child of I", `${s.i}^{tree}`]).trim();
        git(s.repo, ["branch", "child", child]);
        const rows = await expectRows(service, s, [s.u]);
        expect(rows.some((r) => r.oid === child)).toBe(true);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "HEAD detached at W shows I and U",
    SHELL,
    () =>
      withService("t036-detached", async (service) => {
        const s = await stashRepo("t036-detached");
        git(s.repo, ["update-ref", "--no-deref", "HEAD", s.w]);
        await expectRows(service, s, []);
      }),
    TIMEOUT_MS,
  );
});

describe("scope current, details, and failed reads (plan.md D9)", () => {
  caseTest(
    TASK,
    "scope current hides nothing and runs no stash read",
    SHELL,
    () =>
      withService("t036-current", async (service) => {
        const s = await stashRepo("t036-current");
        git(s.repo, ["update-ref", "--no-deref", "HEAD", s.w]);
        const { rows } = await viewRows(service, s.repo, "current");
        const head = oracle(s.repo, [s.w]);
        expect(rows.map((r) => ({ oid: r.oid, parents: r.parents }))).toEqual(head);
        expect(rows.some((r) => r.oid === s.i) && rows.some((r) => r.oid === s.u)).toBe(true);
        expect(service.runner.calls.filter((c) => isParentsRead(c) || isReachRead(c)).length).toBe(0);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "the 005 target of W keeps the real parents, so parent 2 and parent 3 read their changes",
    SHELL,
    () =>
      withService("t036-target", async (service) => {
        const s = await stashRepo("t036-target");
        const v = await viewRows(service, s.repo);
        expect(v.rows.some((r) => r.oid === s.i)).toBe(false);
        for (const parent of [0, 1, 2]) {
          const changes = await service.request<{ files: unknown[] }>("readCommitChanges", { viewId: v.viewId, oid: s.w, parent }, { repositoryId: v.repositoryId, repositoryGeneration: v.generation });
          expect({ parent, state: changes.state, code: changes.code }).toEqual({ parent, state: "succeeded", code: undefined });
        }
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "checkFailedRead keeps its result: a missing root commit gives REPOSITORY_UNAVAILABLE, and the object check holds I and U",
    SHELL,
    () =>
      withService("t036-failed", async (service) => {
        const s = await stashRepo("t036-failed");
        rmSync(join(s.repo, ".git", "objects", s.root.slice(0, 2), s.root.slice(2)), { force: true });
        const { repositoryId, generation } = await service.register(s.repo);
        const view = await opened(service, repositoryId, generation);
        const failed = await load(service, repositoryId, view.viewId, { end: true });
        expect({ state: failed.state, code: failed.code }).toEqual({ state: "failed", code: "REPOSITORY_UNAVAILABLE" });
        const check = service.runner.calls.filter((c) => c.arguments.includes("--batch-check")).at(-1)!;
        const checked = Buffer.from(check.input ?? []).toString("latin1").split("\n");
        expect([s.i, s.u, s.root].filter((oid) => !checked.includes(oid))).toEqual([]);
      }),
    TIMEOUT_MS,
  );
});

describe("search (plan.md D9 step 6)", () => {
  caseTest(
    TASK,
    'a search for "index on" ends without order and matches no hidden commit',
    SHELL,
    () =>
      withService("t036-search", async (service) => {
        const s = await stashRepo("t036-search");
        expect(gitText(s.repo, ["log", "-1", "--format=%s", s.i]).startsWith("index on")).toBe(true);
        const { repositoryId, generation } = await service.register(s.repo);
        const view = await opened(service, repositoryId, generation);
        const done = await search(service, repositoryId, view.viewId, "index on");
        expect({ state: done.state, code: done.code, result: done.result }).toEqual({ state: "succeeded", code: undefined, result: { matches: 0, shallow: false } });
      }),
    TIMEOUT_MS,
  );
});
