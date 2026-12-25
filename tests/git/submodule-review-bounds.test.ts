// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 004 T159, T160: the bounds and the row order of `reviewSubmodules` (contract Δ12).

import { describe, expect } from "bun:test";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { TRUST_INPUT_BYTES } from "../../src/contracts/limits";
import { submoduleConfigListArgs } from "../../src/git-service/commands";
import type { SubmodulePlanRow } from "../../src/contracts/submodules";
import { printOrigin } from "../origin";
import { FIXTURE_ROOT, ownedGit, useFixtureRoot } from "./fixture-root";
import { reuseFixtures } from "./fixture-template";
import { countPath, countWorld, flatName, flatWorld } from "./submodule-count-fixture";
import { gitPath, outcome, readOk, SUCCEEDED, until, valuesOf, workPages } from "./hunk-harness";
import { caseTest, NO_TOTAL_DEADLINE_WAIT_MS, once, type ServiceResponse } from "./service-harness";
import { callsSince, commandOf, gitLocation, objectsWith, resultsOf, reviewSubmodules, refusalsOf, TEXTS, treeGit, treeWorld, underTestSubmodule, type SubmoduleReview, type TreeWorld } from "./submodule-harness";
import { SHELL, review, noticeOf, reviewedTree, withTree, updateMeasured, addUncloned } from "./submodule-review-harness";

printOrigin("../../src/contracts/submodules.ts", import.meta.dir);

useFixtureRoot();
reuseFixtures();

// ---- Feature 004 FR-115: the bound of 1,024 submodules (T159, contract Δ12 "Submodule bound") ----

describe("submodule bound (004 FR-115, contract Δ12 \"Submodule bound\")", () => {
  const boundCase = (name: string, fn: () => Promise<void>) => caseTest("T159", name, SHELL, fn, 10 * 60_000);
  // Literal values, so a bound of 256 turns the cases red.
  const BOUND = 1_024;
  const MIB = 1024 * 1024;
  const indexOrder = (n: number) => Array.from({ length: n }, (_, i) => countPath(i)).sort();

  boundCase("case a: 1,024 gitlinks without clones give no refusal and a token; 1,025 give limit with the 001 §12 text", async () => {
    const w = flatWorld("t159-bound", BOUND, { clone: false });
    await withTree(w, "t159-bound", async (service) => {
      const { repositoryId, r } = await reviewedTree(service, w);
      expect({ outcome: outcome(r.response), rows: r.rows.length, refusals: r.refusals.map((x) => [x.reason, x.path]), token: typeof r.token }).toEqual({ outcome: SUCCEEDED, rows: BOUND, refusals: [], token: "string" });
      addUncloned(w, BOUND, BOUND + 1);
      const over = await reviewSubmodules(service, repositoryId);
      expect({ outcome: outcome(over.response), rows: over.rows.length, limit: over.refusals.filter((x) => x.reason === "limit").map((x) => x.text) }).toEqual({ outcome: SUCCEEDED, rows: BOUND + 1, limit: [TEXTS.limit] });
    });
  });

  // 005 FR-075: the local-edit marks read keeps its own bound of 256 targets.
  boundCase("case e: 300 gitlinks give a local-edit marks read of the first 256 in index order; the 44 later rows get no mark", async () => {
    const w = flatWorld("t159-work", 300, { clone: false });
    await withTree(w, "t159-work", async (service) => {
      const { repositoryId } = await service.register(w.sup);
      const read = await readOk(service, repositoryId);
      // T114: the 256 positions come in 16 pages, and each page gives the same `limited`.
      const { pages, work } = await workPages<{ entries: { path: string; state: string }[]; extraRows: unknown[]; limited: number; next: number | null }>(service, repositoryId, read);
      expect({ pages: pages.length, limited: pages.map((p) => p.limited), entries: work.entries.map((e) => [e.path, e.state]) }).toEqual({
        pages: 16,
        limited: Array.from({ length: 16 }, () => 44),
        entries: indexOrder(300).slice(0, 256).map((path) => [path, "not-initialized"]),
      });
    });
  });

  boundCase("case f: 20 rows whose config listings hold more than 64 MiB in total end the review with OUTPUT_LIMIT", async () => {
    const w = flatWorld("t159-config", 20);
    const block = `[arbareto]\n${Array.from({ length: 35 }, (_, j) => `\tk${j} = ${"a".repeat(100_000)}\n`).join("")}`;
    for (let i = 0; i < 20; i++) appendFileSync(join(w.sup, ".git", "modules", flatName(i), "config"), block);
    // Premise, from the review read of each row: each listing stays below the 4 MiB bound of one row, and all pass 64 MiB together.
    const sizes = Array.from({ length: 20 }, (_, i) => ownedGit(gitPath(), FIXTURE_ROOT, w.sup, submoduleConfigListArgs({ worktree: join(w.sup, ...countPath(i).split("/")) }), { env: w.env }).length);
    console.log(`OBSERVATION T159 case f: listing bytes ${Math.min(...sizes)} to ${Math.max(...sizes)}, total ${sizes.reduce((a, b) => a + b, 0)}`);
    expect({ each: sizes.every((n) => n < TRUST_INPUT_BYTES), total: sizes.reduce((a, b) => a + b, 0) > 64 * MIB }).toEqual({ each: true, total: true });
    await withTree(w, "t159-config", async (service) => {
      const { r } = await reviewedTree(service, w);
      expect({ state: r.response.state, code: r.response.code, token: r.token }).toEqual({ state: "failed", code: "OUTPUT_LIMIT", token: undefined });
    });
  });

  boundCase("case g: readWorkspace with 1,025 gitlinks without clones gives count 1,025 and the first 1,024 paths in index order", async () => {
    const w = flatWorld("t159-notice", BOUND + 1, { clone: false });
    await withTree(w, "t159-notice", async (service) => {
      await underTestSubmodule("status");
      const { repositoryId } = await service.register(w.sup);
      expect(noticeOf(await readOk(service, repositoryId))).toEqual({ count: BOUND + 1, paths: indexOrder(BOUND + 1).slice(0, BOUND), filter: "applied" });
    });
  });
});

// ---- Feature 004 FR-112, FR-115: the config total applies in row order (contract Δ12 "Parallel reads", "Submodule bound") ----

describe("config total in row order (004 FR-112, FR-115)", () => {
  const RUNS = process.env.ARBARETO_EVIDENCE_RUNS === "1" ? 5 : 1;
  const orderCase = (name: string, fn: () => Promise<void>) => caseTest("T159", name, SHELL, fn, 30 * 60_000);
  // Each listing then holds about 3.5 MB, so 20 rows pass 64 MiB and 19 rows do not (case f).
  const BLOCK = `[arbareto]\n${Array.from({ length: 35 }, (_, j) => `\tk${j} = ${"a".repeat(100_000)}\n`).join("")}`;
  const CONFIG_LIST = "config list --show-scope --show-origin -z";
  let shared: { w: TreeWorld; rows: { path: string; name: string }[] } | null = null;
  // 21 cloned rows. `rows` holds them in index order, which sorts the path bytes.
  const world = () => (shared ??= { w: flatWorld("t159-order", 21), rows: Array.from({ length: 21 }, (_, i) => ({ path: countPath(i), name: flatName(i) })).sort((a, b) => (a.path < b.path ? -1 : 1)) });
  // The `config list` review read of the row at `path`.
  const listing = (w: TreeWorld, path: string) => (c: { arguments: readonly string[] }) => {
    const at = gitLocation(c.arguments);
    return at !== null && commandOf(c.arguments).join(" ") === CONFIG_LIST && relative(join(w.sup, ...path.split("/")), resolve(w.sup, at)) === "";
  };

  // `big`: the rows whose listing grows. `failing`: the row whose `config list` exits 128 (runner seam `exit`).
  // `held`: in the 8-lane review, the listing of this row starts only after every other listing exited (runner seam `holdStart`).
  // Each run: a review with small listings gives the token, then the update preflight of this service reads one row at a time, then the list review reads 8 rows at once.
  async function ordered(name: string, big: readonly number[], failing: number, held: number, code: string): Promise<void> {
    const { w, rows } = world();
    const files = big.map((i) => join(w.sup, ".git", "modules", rows[i]!.name, "config"));
    const kept = files.map((file) => readFileSync(file));
    const restore = () => files.forEach((file, i) => writeFileSync(file, kept[i]!));
    const fails = listing(w, rows[failing]!.path);
    const others = rows.filter((_, i) => i !== held).map((row) => listing(w, row.path));
    const results: unknown[] = [];
    try {
      await withTree(w, name, async (service) => {
        await review();
        await underTestSubmodule("submodule-update");
        const { repositoryId } = await service.register(w.sup);
        for (let run = 0; run < RUNS; run++) {
          const r = await reviewSubmodules(service, repositoryId);
          expect({ run, outcome: outcome(r.response), token: typeof r.token }).toEqual({ run, outcome: SUCCEEDED, token: "string" });
          for (const file of files) appendFileSync(file, BLOCK);
          service.runner.inject.exit = (c) => (fails(c) ? 128 : undefined);
          try {
            const { response: one, peak } = await updateMeasured(service, w.sup, repositoryId, r);
            const read = await readOk(service, repositoryId);
            const from = service.runner.calls.length;
            const release = service.runner.holdStart(once(listing(w, rows[held]!.path)));
            let eight: ServiceResponse;
            try {
              const id = service.send("reviewSubmodules", { snapshotId: read.snapshotId }, { repositoryId, repositoryGeneration: read.generation });
              await until(() => others.every((m) => callsSince(service, from).some((c) => m(c) && c.exit !== undefined)), "every other listing", NO_TOTAL_DEADLINE_WAIT_MS);
              release();
              eight = await service.response(id, NO_TOTAL_DEADLINE_WAIT_MS);
            } finally {
              release();
            }
            results.push({ one: { state: one.state, code: one.code, peak }, eight: { state: eight.state, code: eight.code, result: eight.result } });
          } finally {
            service.runner.inject.exit = undefined;
            restore();
          }
        }
      }, 1);
    } finally {
      restore();
    }
    console.log(`OBSERVATION T159 order ${name}: ${JSON.stringify(results)}`);
    expect(results).toEqual(Array.from({ length: RUNS }, () => ({ one: { state: "failed", code, peak: 1 }, eight: { state: "failed", code, result: undefined } })));
  }

  orderCase(`rows 0 to 19 pass 64 MiB at row 19, and row 20 fails first: OUTPUT_LIMIT with 1 lane and with 8 lanes, in each of ${RUNS} runs`, () =>
    ordered("t159-order-limit", Array.from({ length: 20 }, (_, i) => i), 20, 19, "OUTPUT_LIMIT"),
  );

  orderCase(`row 17 fails before the rows pass 64 MiB, and the listing of row 16 ends last: GIT_FAILED with 1 lane and with 8 lanes, in each of ${RUNS} runs`, () =>
    ordered("t159-order-failed", Array.from({ length: 21 }, (_, i) => i).filter((i) => i !== 17), 17, 16, "GIT_FAILED"),
  );
});

// ---- Feature 004 FR-115: a nested listing with more gitlinks than the bound keeps none of them (contract Δ12 "Submodule bound") ----

describe("nested listing bound (004 FR-115)", () => {
  // One cloned row `p` whose commit records `n` gitlinks without a clone.
  const nestedWorld = (name: string, n: number) => {
    const w = countWorld(name, [{ path: "p", name: "p" }], { clone: false, nested: Array.from({ length: n }, (_, i) => ({ path: countPath(i), name: flatName(i) })) });
    treeGit(w, w.sup, ["submodule", "update", "--init", "-q", "--", "p"]);
    return w;
  };
  // The list review (8 lanes) and the review scoped to `p` (1 lane): the outcome, the count of rows below `p`, and the `limit` texts.
  async function reviews(w: TreeWorld, name: string): Promise<unknown[]> {
    const out: unknown[] = [];
    await withTree(w, name, async (service) => {
      await review();
      const { repositoryId } = await service.register(w.sup);
      for (const scope of [undefined, { path: "p" }]) {
        const read = await readOk(service, repositoryId);
        const response = await service.request("reviewSubmodules", { snapshotId: read.snapshotId, ...(scope === undefined ? {} : { scope }) }, { repositoryId, repositoryGeneration: read.generation });
        const rows = objectsWith<SubmodulePlanRow>(response.result, ["rowId", "action"]);
        out.push({ outcome: outcome(response), p: rows.filter((row) => row.path === "p").length, below: rows.filter((row) => row.path.startsWith("p/")).length, limit: refusalsOf(response.result).filter((x) => x.reason === "limit").map((x) => x.text) });
      }
    });
    return out;
  }

  caseTest("T160", "a nested listing of 1,025 gitlinks keeps none of them and gives limit, with 8 lanes and with 1 lane", SHELL, async () => {
    const results = await reviews(nestedWorld("t160-listing-1025", 1_025), "t160-listing-1025");
    expect(results).toEqual([0, 1].map(() => ({ outcome: SUCCEEDED, p: 1, below: 0, limit: [TEXTS.limit] })));
  }, 10 * 60_000);

  // `p` and 1,024 rows below it pass the bound, so the count gives limit after the rows that fit (case 2b).
  caseTest("T160", "a nested listing of 1,024 gitlinks keeps them: the review lists the 1,023 rows below p that fit the bound and gives limit, with 8 lanes and with 1 lane", SHELL, async () => {
    const results = await reviews(nestedWorld("t160-listing-1024", 1_024), "t160-listing-1024");
    expect(results).toEqual([0, 1].map(() => ({ outcome: SUCCEEDED, p: 1, below: 1_023, limit: [TEXTS.limit] })));
  }, 10 * 60_000);
});

// ---- Feature 004 FR-112: the nested reads of a level run at most `lanes` ahead of the depth-first apply (contract Δ12 "Parallel reads") ----

describe("nested read window (004 FR-112)", () => {
  caseTest("T159", "20 rows with one nested row each: while the level read of r00 waits, only the nested reads of r01 to r08 start; the update preflight with one lane observes the same values", SHELL, async () => {
    const names = Array.from({ length: 20 }, (_, i) => `r${String(i).padStart(2, "0")}`);
    const w = treeWorld("t159-nested-window", Object.fromEntries(names.map((name) => [name, { x: {} }])));
    const at = (path: string) => (c: { arguments: readonly string[] }) => {
      const location = gitLocation(c.arguments);
      return location !== null && relative(join(w.sup, ...path.split("/")), resolve(w.sup, location)) === "";
    };
    // A nested read starts with `cat-file --batch-check` in its row and ends with `ls-tree` (contract Δ12 "Parallel reads").
    const began = (name: string) => (c: { arguments: readonly string[] }) => at(name)(c) && commandOf(c.arguments).join(" ") === "cat-file --batch-check";
    const ended = (name: string) => (c: { arguments: readonly string[]; exit?: unknown }) => at(name)(c) && commandOf(c.arguments)[0] === "ls-tree" && c.exit !== undefined;
    await withTree(w, "t159-nested-window", async (service) => {
      await review();
      const { repositoryId } = await service.register(w.sup);
      const read = await readOk(service, repositoryId);
      const from = service.runner.calls.length;
      // The first read of the level of r00 holds the depth-first apply at r00.
      const release = service.runner.holdStart(once(at("r00/x")));
      let response: ServiceResponse;
      let started: string[];
      try {
        const id = service.send("reviewSubmodules", { snapshotId: read.snapshotId }, { repositoryId, repositoryGeneration: read.generation });
        await until(() => names.filter((name) => callsSince(service, from).some(ended(name))).length >= 9, "nine nested reads", NO_TOTAL_DEADLINE_WAIT_MS);
        started = names.slice(1).filter((name) => callsSince(service, from).some(began(name)));
        release();
        response = await service.response(id, NO_TOTAL_DEADLINE_WAIT_MS);
      } finally {
        release();
      }
      console.log(`OBSERVATION T159 nested window: started while r00 waits ${JSON.stringify(started)}`);
      expect({ outcome: outcome(response), started }).toEqual({ outcome: SUCCEEDED, started: names.slice(1, 9) });
      const r: SubmoduleReview = { read, response, token: valuesOf(response.result, "submoduleReviewToken")[0] as string | undefined, rows: objectsWith<SubmodulePlanRow>(response.result, ["rowId", "action"]), programs: [], refusals: refusalsOf(response.result) };
      expect({ rows: r.rows.length, refusals: r.refusals.length, token: typeof r.token }).toEqual({ rows: 40, refusals: 0, token: "string" });
      // The preflight observer of this service reads one row at a time, so another order or another observed value gives STALE_REVIEW.
      await underTestSubmodule("submodule-update");
      const { response: updated, peak } = await updateMeasured(service, w.sup, repositoryId, r);
      expect({ outcome: outcome(updated), peak, states: [...new Set(resultsOf(updated).map((row) => row.state))], rows: resultsOf(updated).length }).toEqual({ outcome: SUCCEEDED, peak: 1, states: ["unchanged"], rows: 40 });
    }, 1);
  }, 20 * 60_000);
});
