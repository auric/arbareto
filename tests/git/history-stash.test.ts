// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T036 (SC-006) and T077: History rows of a stash entry through the in-process service (plan.md D9, spec FR-026, FR-027, 002 FR-047).
// The oracle decides a shown commit from the plain `rev-list` of the other starts. It shares no code with `history-view.ts`.

import { describe, expect } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { HISTORY_LOAD_MARGIN } from "../../src/contracts/limits";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { allRows, fold, git, gitPath, gitText, hiddenStashParents, isLoad, isSearch, load, opened, oracle, rows as readRows, search, waitFor, type OracleRow, type Searched, type ViewRow } from "./history-view-harness";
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
  // Empty for an entry without `-u`.
  u: string;
}

// `count` commits in one line on main, with rising committer dates before the dates of R and H.
function lineStream(count: number): string {
  let out = "";
  for (let k = 1; k <= count; k++) out += `commit refs/heads/main\nmark :${k}\ncommitter L <l@example.invalid> ${1_600_000_000 + k} +0000\ndata 1\nL\n${k > 1 ? `from :${k - 1}\n` : ""}\n`;
  return out;
}

// main: `line` commits, then R, H. One entry from `git stash push -u`: W with parents H, I, and U (git-stash(1) "DISCUSSION").
// `untracked: false` pushes without `-u`, so W has parents H and I.
async function stashRepo(name: string, { line = 0, untracked = true } = {}): Promise<Stashed> {
  const repo = fixtureDir(`${name}/repo`);
  git(repo, ["init", "-q", "-b", "main"]);
  if (line > 0) {
    git(repo, ["fast-import", "--quiet"], { input: Buffer.from(lineStream(line)) });
    git(repo, ["reset", "-q", "--hard"]);
  }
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
  git(repo, ["stash", "push", "-q", ...(untracked ? ["-u"] : []), "-m", "entry"]);
  const [w, h, i, u] = gitText(repo, ["rev-list", "--parents", "-n", "1", "refs/stash"]).trim().split(" ") as [string, string, string, string?];
  expect(gitText(repo, ["rev-parse", "HEAD"]).trim()).toBe(h);
  return { repo, root, h, w, i, u: u ?? "" };
}

// The FR-026 rows: the view order without the hidden parents of W, the commit of `refs/stash`. W keeps its real parents.
function expected(s: Pick<Stashed, "repo" | "w">): { rows: OracleRow[]; hidden: string[]; cellsOf: OracleRow[] } {
  const hidden = hiddenStashParents(s.repo);
  const all = oracle(s.repo);
  const rows = all.filter((r) => !hidden.includes(r.oid));
  // The layout uses the parents without the hidden commits (plan.md D9 step 6).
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

// These tests only read. They share one build. A test that writes refs or objects keeps its own build.
let plain: Promise<Stashed> | null = null;
const plainRepo = () => (plain ??= stashRepo("t036-shared"));

describe("SC-006: stash rows in scope all (FR-026, FR-027)", () => {
  caseTest(
    TASK,
    "only main at H: the W row keeps its label and real parents, I and U show no row, and the reads add at most 3 processes",
    SHELL,
    () =>
      withService("t036-plain", async (service) => {
        const s = await plainRepo();
        await expectRows(service, s, [s.i, s.u]);
        // T077: the walk line of W gives its raw parents, so no parents read runs (plan.md D9 step 2).
        expect(service.runner.calls.filter(isParentsRead).length).toBe(0);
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
        const s = await plainRepo();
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

describe("search (plan.md D9 step 7)", () => {
  caseTest(
    TASK,
    'a search for "index on" ends without order and matches no hidden commit',
    SHELL,
    () =>
      withService("t036-search", async (service) => {
        const s = await plainRepo();
        expect(gitText(s.repo, ["log", "-1", "--format=%s", s.i]).startsWith("index on")).toBe(true);
        const { repositoryId, generation } = await service.register(s.repo);
        const view = await opened(service, repositoryId, generation);
        const done = await search(service, repositoryId, view.viewId, "index on");
        expect({ state: done.state, code: done.code, result: done.result }).toEqual({ state: "succeeded", code: undefined, result: { matches: 0, shallow: false } });
      }),
    TIMEOUT_MS,
  );

  // Feature 014 contract Δ3: the unordered mode needs a row for each flag, so a hidden parent takes no flag.
  caseTest(
    TASK,
    "a feature 014 path search ends without order and matches no hidden commit",
    SHELL,
    () =>
      withService("t036-path", async (service) => {
        const s = await plainRepo();
        const walked = gitText(s.repo, ["rev-list", "--all", "--", "f.txt"]).split("\n").filter((l) => l !== "");
        expect(walked).toContain(s.i);
        const hidden = hiddenStashParents(s.repo);
        const { repositoryId, generation } = await service.register(s.repo);
        const view = await opened(service, repositoryId, generation);
        const done = await service.request<Searched>("searchHistory", { viewId: view.viewId, paths: ["f.txt"] }, { repositoryId });
        expect({ state: done.state, code: done.code, result: done.result }).toEqual({ state: "succeeded", code: undefined, result: { matches: walked.filter((oid) => !hidden.includes(oid)).length, shallow: false } });
      }),
    TIMEOUT_MS,
  );
});

const T077 = "T077";
// Contract Δ3 `loadHistory`: the stop row of a `{row: 0}` load in a new view.
const STOP = 1 + 2 * HISTORY_LOAD_MARGIN;
// Far above the hold bound of stop row + 2 lines and a 64 KiB pipe, so the walk cannot end by itself first.
const LINE = 12_000;
let big: Promise<Stashed> | null = null;
const bigRepo = () => (big ??= stashRepo("t077-big", { line: LINE }));

const rowsOf = (rows: readonly ViewRow[]) => rows.map((r) => ({ oid: r.oid, parents: r.parents }));
// The calls from index `from` on: each one that `match` takes, and the ended ones among them.
const asked = (service: Service, match: (call: { arguments: readonly string[] }) => boolean, from: number) => service.runner.calls.slice(from).filter(match);
const ended = (service: Service, match: (call: { arguments: readonly string[] }) => boolean, from: number) => asked(service, match, from).filter((c) => c.exit !== undefined);

describe("T077: the reads run in the first load or search (plan.md D9 steps 2, 3, and 8)", () => {
  caseTest(
    T077,
    "openHistory runs no rev-list",
    SHELL,
    () =>
      withService("t077-open", async (service) => {
        const s = await plainRepo();
        const { repositoryId, generation } = await service.register(s.repo);
        const before = service.runner.calls.length;
        await opened(service, repositoryId, generation);
        expect(service.runner.calls.slice(before).filter((c) => c.arguments.includes("rev-list")).map((c) => c.arguments)).toEqual([]);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    T077,
    "the first row load runs the 2 reads, and a second load runs none",
    SHELL,
    () =>
      withService("t077-second", async (service) => {
        const s = await bigRepo();
        const { repositoryId, generation } = await service.register(s.repo);
        const view = await opened(service, repositoryId, generation);
        const before = service.runner.calls.length;
        const first = await load(service, repositoryId, view.viewId, { row: 0 });
        expect({ state: first.state, code: first.code, rows: first.result?.rows, complete: first.result?.complete }).toEqual({ state: "succeeded", code: undefined, rows: STOP, complete: false });
        expect(asked(service, isReachRead, before).length).toBe(2);
        const second = await load(service, repositoryId, view.viewId, { end: true });
        expect({ state: second.state, code: second.code, complete: second.result?.complete }).toEqual({ state: "succeeded", code: undefined, complete: true });
        expect({ reads: asked(service, isReachRead, before).length, walks: asked(service, isLoad, before).length }).toEqual({ reads: 2, walks: 2 });
        expect(rowsOf(await allRows(service, repositoryId, view.viewId, second.result!.rows))).toEqual(expected(s).rows);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    T077,
    "a stash without -u and a one-parent W give the oracle rows without a failure",
    SHELL,
    () =>
      withService("t077-parents", async (service) => {
        const s = await stashRepo("t077-no-u", { untracked: false });
        expect({ u: s.u, hidden: expected(s).hidden }).toEqual({ u: "", hidden: [s.i] });
        expect(rowsOf((await viewRows(service, s.repo)).rows)).toEqual(expected(s).rows);
        const o = await stashRepo("t077-one");
        const w = gitText(o.repo, ["commit-tree", "-p", o.h, "-m", "one parent", `${o.h}^{tree}`]).trim();
        git(o.repo, ["update-ref", "refs/stash", w]);
        expect(expected({ repo: o.repo, w }).hidden).toEqual([]);
        const { rows } = await viewRows(service, o.repo);
        expect(rowsOf(rows)).toEqual(expected({ repo: o.repo, w }).rows);
        expect(rows.find((r) => r.oid === w)?.labels).toContainEqual({ kind: "stash", name: "stash", invalidUtf8: false });
      }),
    TIMEOUT_MS,
  );

  caseTest(
    T077,
    "a row load gives the oracle rows with the reads held until the walk exits",
    SHELL,
    () =>
      withService("t077-held", async (service) => {
        const s = await plainRepo();
        const { repositoryId, generation } = await service.register(s.repo);
        const view = await opened(service, repositoryId, generation);
        const before = service.runner.calls.length;
        const release = service.runner.holdStart(isReachRead);
        try {
          const pending = load(service, repositoryId, view.viewId, { row: 0 });
          // A failed check before the await must not end the case through the disposed service.
          pending.catch(() => {});
          await waitFor("the walk exit", () => ended(service, isLoad, before).length === 1);
          expect({ walk: ended(service, isLoad, before)[0]!.exit!.exitCode, asked: asked(service, isReachRead, before).length, ended: ended(service, isReachRead, before).length }).toEqual({ walk: 0, asked: 2, ended: 0 });
          release();
          const loaded = await pending;
          expect({ state: loaded.state, code: loaded.code, complete: loaded.result?.complete }).toEqual({ state: "succeeded", code: undefined, complete: true });
          expect(rowsOf(await allRows(service, repositoryId, view.viewId, loaded.result!.rows))).toEqual(expected(s).rows);
        } finally {
          release();
        }
      }),
    TIMEOUT_MS,
  );

  caseTest(
    T077,
    "a row load gives the oracle rows with the walk stdout paused until the reads end",
    SHELL,
    () =>
      withService("t077-paused", async (service) => {
        const s = await plainRepo();
        const { repositoryId, generation } = await service.register(s.repo);
        const view = await opened(service, repositoryId, generation);
        const before = service.runner.calls.length;
        const resume = service.runner.pauseStdout(isLoad);
        try {
          const pending = load(service, repositoryId, view.viewId, { row: 0 });
          // A failed check before the await must not end the case through the disposed service.
          pending.catch(() => {});
          await waitFor("both reads end", () => ended(service, isReachRead, before).length === 2);
          expect(ended(service, isLoad, before).length).toBe(0);
          resume();
          const loaded = await pending;
          expect({ state: loaded.state, code: loaded.code, complete: loaded.result?.complete }).toEqual({ state: "succeeded", code: undefined, complete: true });
          expect(rowsOf(await allRows(service, repositoryId, view.viewId, loaded.result!.rows))).toEqual(expected(s).rows);
        } finally {
          resume();
        }
      }),
    TIMEOUT_MS,
  );

  caseTest(
    T077,
    "a walk above stop row + 2 lines ends at that bound",
    SHELL,
    () =>
      withService("t077-bound", async (service) => {
        const s = await bigRepo();
        const { repositoryId, generation } = await service.register(s.repo);
        const view = await opened(service, repositoryId, generation);
        const before = service.runner.calls.length;
        const release = service.runner.holdStart(isReachRead);
        try {
          const pending = load(service, repositoryId, view.viewId, { row: 0 });
          // A failed check before the await must not end the case through the disposed service.
          pending.catch(() => {});
          await waitFor("the walk exit", () => ended(service, isLoad, before).length === 1);
          const walk = ended(service, isLoad, before)[0]!;
          // A full collector stops only the walk (contract §6 "Byte caps"), so the held reads still wait.
          expect({ exitCode: walk.exit!.exitCode, limited: walk.stdoutLimited, asked: asked(service, isReachRead, before).length, ended: ended(service, isReachRead, before).length }).toEqual({ exitCode: null, limited: true, asked: 2, ended: 0 });
          release();
          const loaded = await pending;
          expect({ state: loaded.state, code: loaded.code, rows: loaded.result?.rows, complete: loaded.result?.complete }).toEqual({ state: "succeeded", code: undefined, rows: STOP, complete: false });
          expect(rowsOf(await allRows(service, repositoryId, view.viewId, STOP))).toEqual(expected(s).rows.slice(0, STOP));
        } finally {
          release();
        }
      }),
    TIMEOUT_MS,
  );

  caseTest(
    T077,
    "an injected exit 128 of a read runs checkFailedRead, before the walk and beside it",
    SHELL,
    () =>
      withService("t077-exit", async (service) => {
        const s = await plainRepo();
        service.runner.inject.exit = (call) => (isReachRead(call) ? 128 : undefined);
        const { repositoryId, generation } = await service.register(s.repo);
        for (const need of [{ end: true }, { row: 0 }] as const) {
          const view = await opened(service, repositoryId, generation);
          const before = service.runner.calls.length;
          const failed = await load(service, repositoryId, view.viewId, need);
          expect({ need, state: failed.state, code: failed.code }).toEqual({ need, state: "failed", code: "GIT_FAILED" });
          const calls = service.runner.calls.slice(before);
          const last = calls.findLastIndex(isReachRead);
          // `checkFailedRead` ends with the object check (contract §7 "Missing objects").
          expect({ reads: calls.filter(isReachRead).length, check: calls.slice(last + 1).some((c) => c.arguments.includes("--batch-check")) }).toEqual({ reads: 2, check: true });
        }
      }),
    TIMEOUT_MS,
  );
});

describe("T077 review: exact reads and failure paths (plan.md D9 steps 2, 3, 7, and 8)", () => {
  caseTest(
    T077,
    "a stash ref whose parent 2 is an ancestor of parent 1 shows that parent and gives the oracle rows",
    SHELL,
    () =>
      withService("t077-crafted", async (service) => {
        // main: M. A crafted `refs/stash` W with parents B and A, where A is the parent of B and only W reaches B.
        const repo = fixtureDir("t077-crafted/repo");
        git(repo, ["init", "-q", "-b", "main"]);
        await Bun.write(join(repo, "f.txt"), "1\n");
        git(repo, ["add", "f.txt"]);
        git(repo, ["commit", "-q", "--no-verify", "-m", "M"]);
        const tree = gitText(repo, ["rev-parse", "HEAD^{tree}"]).trim();
        const a = gitText(repo, ["commit-tree", "-m", "A", tree]).trim();
        const b = gitText(repo, ["commit-tree", "-p", a, "-m", "B", tree]).trim();
        const w = gitText(repo, ["commit-tree", "-p", b, "-p", a, "-m", "W", tree]).trim();
        git(repo, ["update-ref", "refs/stash", w]);
        expect(expected({ repo, w }).hidden).toEqual([]);
        const { rows } = await viewRows(service, repo);
        expect(rowsOf(rows)).toEqual(expected({ repo, w }).rows);
        expect(rows.some((r) => r.oid === a)).toBe(true);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    T077,
    "a failed read with a changed replace digest gives HISTORY_CHANGED topology, before the walk and beside it",
    SHELL,
    () =>
      withService("t077-replace-changed", async (service) => {
        const s = await stashRepo("t077-replace-changed");
        service.runner.inject.exit = (call) => (isReachRead(call) ? 128 : undefined);
        const { repositoryId, generation } = await service.register(s.repo);
        const tree = gitText(s.repo, ["rev-parse", `${s.root}^{tree}`]).trim();
        for (const need of [{ end: true }, { row: 0 }] as const) {
          const view = await opened(service, repositoryId, generation);
          // A replace ref after the open changes the replace digest of the view (contract Δ8).
          const other = gitText(s.repo, ["commit-tree", "-m", `replacement for ${JSON.stringify(need)}`, tree]).trim();
          git(s.repo, ["replace", "-f", s.root, other]);
          const failed = await load(service, repositoryId, view.viewId, need);
          expect({ need, state: failed.state, code: failed.code, reason: failed.result?.reason }).toEqual({ need, state: "failed", code: "HISTORY_CHANGED", reason: "topology" });
        }
      }),
    TIMEOUT_MS,
  );

  caseTest(
    T077,
    "a load for a hidden parent walks nothing, and a row read of it gives none",
    SHELL,
    () =>
      withService("t077-hidden-target", async (service) => {
        const s = await bigRepo();
        const { repositoryId, generation } = await service.register(s.repo);
        const view = await opened(service, repositoryId, generation);
        const before = service.runner.calls.length;
        const loaded = await load(service, repositoryId, view.viewId, { oid: s.i });
        expect({ state: loaded.state, code: loaded.code, complete: loaded.result?.complete }).toEqual({ state: "succeeded", code: undefined, complete: false });
        expect({ walks: asked(service, isLoad, before).length, reads: asked(service, isReachRead, before).length }).toEqual({ walks: 0, reads: 2 });
        for (const oid of [s.i, s.u]) {
          const read = await readRows(service, repositoryId, view.viewId, { oid });
          expect({ oid, state: read.state, target: read.result?.target }).toEqual({ oid, state: "succeeded", target: "none" });
        }
      }),
    TIMEOUT_MS,
  );

  caseTest(
    T077,
    "a read that fails while the walk still streams ends the walk and runs checkFailedRead",
    SHELL,
    () =>
      withService("t077-fail-beside", async (service) => {
        const s = await bigRepo();
        service.runner.inject.exit = (call) => (isReachRead(call) ? 128 : undefined);
        const { repositoryId, generation } = await service.register(s.repo);
        const view = await opened(service, repositoryId, generation);
        const before = service.runner.calls.length;
        const release = service.runner.holdStart(isReachRead);
        const resume = service.runner.pauseStdout(isLoad);
        try {
          const pending = load(service, repositoryId, view.viewId, { row: 0 });
          // A failed check before the await must not end the case through the disposed service.
          pending.catch(() => {});
          await waitFor("the walk request", () => asked(service, isLoad, before).length === 1);
          release();
          const failed = await pending;
          expect({ state: failed.state, code: failed.code }).toEqual({ state: "failed", code: "GIT_FAILED" });
          // The walk had no stdout to end it, so the service ended it.
          expect(asked(service, isLoad, before)[0]!.exit?.exitCode).toBeNull();
          const calls = service.runner.calls.slice(before);
          expect(calls.slice(calls.findLastIndex(isReachRead) + 1).some((c) => c.arguments.includes("--batch-check"))).toBe(true);
        } finally {
          release();
          resume();
        }
      }),
    TIMEOUT_MS,
  );

  caseTest(
    T077,
    "a failed read in a search runs checkFailedRead and starts no grep stream",
    SHELL,
    () =>
      withService("t077-search-exit", async (service) => {
        const s = await plainRepo();
        service.runner.inject.exit = (call) => (isReachRead(call) ? 128 : undefined);
        const { repositoryId, generation } = await service.register(s.repo);
        const view = await opened(service, repositoryId, generation);
        const before = service.runner.calls.length;
        const done = await search(service, repositoryId, view.viewId, "index on");
        expect({ state: done.state, code: done.code }).toEqual({ state: "failed", code: "GIT_FAILED" });
        const calls = service.runner.calls.slice(before);
        expect({ reads: calls.filter(isReachRead).length, greps: calls.filter(isSearch).length, check: calls.slice(calls.findLastIndex(isReachRead) + 1).some((c) => c.arguments.includes("--batch-check")) }).toEqual({ reads: 2, greps: 0, check: true });
      }),
    TIMEOUT_MS,
  );

  caseTest(
    T077,
    "a cancel while the walk frames are held leaves the filter unknown, and the next load runs the reads again",
    SHELL,
    () =>
      withService("t077-cancel-held", async (service) => {
        const s = await plainRepo();
        const { repositoryId, generation } = await service.register(s.repo);
        const view = await opened(service, repositoryId, generation);
        const before = service.runner.calls.length;
        const release = service.runner.holdStart(isReachRead);
        try {
          const request = service.send("loadHistory", { viewId: view.viewId, need: { row: 0 } }, { repositoryId });
          const operationId = await service.operationId(request);
          await waitFor("the walk exit", () => ended(service, isLoad, before).length === 1);
          await service.cancel(operationId);
          release();
          const canceled = await service.response(request);
          expect({ state: canceled.state, result: canceled.result }).toEqual({ state: "canceled", result: { rows: 0, complete: false } });
        } finally {
          release();
        }
        const again = service.runner.calls.length;
        const loaded = await load(service, repositoryId, view.viewId, { end: true });
        expect({ state: loaded.state, code: loaded.code, complete: loaded.result?.complete }).toEqual({ state: "succeeded", code: undefined, complete: true });
        expect(asked(service, isReachRead, again).length).toBe(2);
        expect(rowsOf(await allRows(service, repositoryId, view.viewId, loaded.result!.rows))).toEqual(expected(s).rows);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    T077,
    "a replace ref on W hides nothing and shows no I or U, and an annotated tag at I shows I",
    SHELL,
    () =>
      withService("t077-replace-tag", async (service) => {
        const s = await stashRepo("t077-replace-w");
        const n = gitText(s.repo, ["commit-tree", "-p", s.h, "-m", "replacement of W", `${s.w}^{tree}`]).trim();
        git(s.repo, ["replace", s.w, n]);
        const replaced = expected(s);
        expect(replaced.hidden).toEqual([]);
        const { rows } = await viewRows(service, s.repo);
        expect(rowsOf(rows)).toEqual(replaced.rows);
        expect({ w: rows.find((r) => r.oid === s.w)?.parents, iu: rows.filter((r) => r.oid === s.i || r.oid === s.u).length }).toEqual({ w: [s.h], iu: 0 });
        const t = await stashRepo("t077-tag-i");
        git(t.repo, ["tag", "-a", "-m", "tag at I", "at-i", t.i]);
        const tagged = expected(t);
        expect(tagged.hidden).toEqual([t.u]);
        expect(rowsOf((await viewRows(service, t.repo)).rows)).toEqual(tagged.rows);
      }),
    TIMEOUT_MS,
  );
});
