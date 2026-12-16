// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T013: the filter-mode reduced graph against a brute-force BFS oracle (plan.md P1 and D4, data-model.md §7, spec FR-033, FR-034, SC-008).

import { expect, test } from "bun:test";
import { ReducedGraph, union } from "../../src/git-service/history-reduced";
import { printOrigin } from "../origin";
import { PERF_CACHE_ROOT } from "../windows/perf-fixtures";
import { FIXTURE_ROOT, ownedGit, useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { buildSmallFixtures, H200K, largeCase, largeFixture, rng, shallowCommits, startPoints } from "./history-fixtures";
import { VIEW } from "./history-order-facts";

printOrigin("../../src/git-service/history-reduced.ts", import.meta.dir);

const TASK = "T013";
const SMALL_TIMEOUT_MS = 300_000;
const LARGE_TIMEOUT_MS = 60 * 60_000;
// The chunk sizes of the random feed. A chunk end is a point where the test checks the settled prefix.
const MAX_CHUNK = 300;

interface Rows {
  oids: string[];
  // Row indices of the Git parents, in Git order.
  parents: number[][];
  shallow: boolean[];
}

interface Tally {
  matches: number;
  edges: number;
  skips: number;
  noEarlier: number;
  roots: number;
  boundaries: number;
  stepMs: number;
}

// The FR-033 definition by brute force: from each match, walk the parent paths and stop at the first match on each path.
function oracle(rows: Rows, match: boolean[]): Map<number, Map<number, boolean>> {
  const nearest = new Map<number, Map<number, boolean>>();
  for (let m = 0; m < rows.oids.length; m++) {
    if (!match[m]) continue;
    const found = new Map<number, boolean>();
    const seen = new Set<number>();
    const queue = [...rows.parents[m]!];
    while (queue.length > 0) {
      const x = queue.pop()!;
      if (seen.has(x)) continue;
      seen.add(x);
      if (match[x]) found.set(x, rows.parents[m]!.includes(x));
      else queue.push(...rows.parents[x]!);
    }
    nearest.set(m, found);
  }
  return nearest;
}

// True when match row `m` reaches a row at or after `processed` through processed rows that do not match.
function reachesUnprocessed(rows: Rows, match: boolean[], m: number, processed: number): boolean {
  const seen = new Set<number>();
  const queue = [...rows.parents[m]!];
  while (queue.length > 0) {
    const x = queue.pop()!;
    if (x >= processed) return true;
    if (seen.has(x) || match[x]) continue;
    seen.add(x);
    queue.push(...rows.parents[x]!);
  }
  return false;
}

function prove(label: string, rows: Rows, match: boolean[], seed: number): Tally {
  const fail = (message: string): never => {
    throw new Error(`${label}: ${message}`);
  };
  const expected = oracle(rows, match);
  // The row of each match sequence number.
  const rowOf = match.flatMap((x, i) => (x ? [i] : []));
  const emitted = rowOf.map(() => new Map<number, boolean>());
  const graph = new ReducedGraph();
  const random = rng(seed);
  let settled = 0;
  let edges = 0;
  let stepMs = 0;
  for (let processed = 0; processed < rows.oids.length; ) {
    const end = Math.min(rows.oids.length, processed + 1 + Math.floor(random() * MAX_CHUNK));
    const before = performance.now();
    for (; processed < end; processed++) graph.step(processed, rows.parents[processed]!, match[processed]!);
    stepMs += performance.now() - before;
    for (; edges < graph.edges; edges++) {
      const e = graph.edgeAt(edges);
      if (e.from < settled) fail(`edge ${JSON.stringify(e)} starts below the settled prefix ${settled}`);
      if (emitted[e.from]!.has(rowOf[e.to]!)) fail(`edge ${JSON.stringify(e)} repeats`);
      emitted[e.from]!.set(rowOf[e.to]!, e.direct);
    }
    const now = graph.settled();
    if (now < settled || now > graph.matches) fail(`the settled prefix goes from ${settled} to ${now} with ${graph.matches} matches`);
    // plan.md D4: a settled match has all its edges.
    for (; settled < now; settled++) {
      const m = rowOf[settled]!;
      if (!Bun.deepEquals(sorted(emitted[settled]!), sorted(expected.get(m)!))) fail(`settled match ${settled} (row ${m}) has edges ${JSON.stringify(sorted(emitted[settled]!))}, the oracle gives ${JSON.stringify(sorted(expected.get(m)!))}`);
    }
    // plan.md D4: the first match that is not settled can still get an edge.
    if (now < graph.matches && !reachesUnprocessed(rows, match, rowOf[now]!, processed)) fail(`match ${now} after row ${processed - 1} has all its edges, but it is not settled`);
  }
  if (settled !== rowOf.length || graph.matches !== rowOf.length) fail(`${settled} settled of ${graph.matches} processed matches, ${rowOf.length} expected`);

  const tally: Tally = { matches: rowOf.length, edges: graph.edges, skips: 0, noEarlier: 0, roots: 0, boundaries: 0, stepMs };
  rowOf.forEach((m, q) => {
    for (const direct of emitted[q]!.values()) if (!direct) tally.skips++;
    const none = expected.get(m)!.size === 0;
    const parentless = rows.parents[m]!.length === 0;
    // data-model.md §7: "No earlier matching commit", except for a true root or a shallow boundary.
    if (graph.noEarlier(q) !== (none && !parentless)) fail(`match ${q} (row ${m}): noEarlier ${graph.noEarlier(q)}, ${expected.get(m)!.size} nearest, ${rows.parents[m]!.length} parents`);
    if (none && !parentless) tally.noEarlier++;
    if (parentless && rows.shallow[m]) tally.boundaries++;
    else if (parentless) tally.roots++;
  });
  expect(() => graph.edgeAt(graph.edges)).toThrow(RangeError);
  return tally;
}

function sorted(edges: Map<number, boolean>): [number, boolean][] {
  return [...edges].sort((a, b) => a[0] - b[0]);
}

// Seeded random match sets, plus the empty and the full set. One set also holds every row without parents.
function matchSets(rows: Rows, seed: number): { name: string; match: boolean[] }[] {
  const n = rows.oids.length;
  const random = rng(seed);
  const share = (p: number) => Array.from({ length: n }, () => random() < p);
  const single = Math.floor(random() * n);
  return [
    { name: "none", match: share(0) },
    { name: "all", match: share(1) },
    { name: "one", match: Array.from({ length: n }, (_, i) => i === single) },
    { name: "p0.5", match: share(0.5) },
    { name: "p0.1", match: share(0.1) },
    { name: "p0.01", match: share(0.01) },
    { name: "p0.3+parentless", match: share(0.3).map((x, i) => x || rows.parents[i]!.length === 0) },
  ];
}

describeGit("history reduced graph", (git) => {
  useFixtureRoot();

  function rowsOf(root: string, repo: string): Rows {
    const boundary = shallowCommits(git, root, repo);
    const lines = ownedGit(git, root, repo, VIEW, { input: Buffer.from(startPoints(git, root, repo).map((p) => `${p}\n`).join("")) }).toString("latin1").split("\n").filter((l) => l !== "").map((l) => l.split(" "));
    const index = new Map(lines.map(([oid], i) => [oid!, i]));
    return {
      oids: lines.map(([oid]) => oid!),
      parents: lines.map(([, ...parents]) => parents.map((p) => index.get(p) ?? -1)),
      shallow: lines.map(([oid]) => boundary.has(oid!)),
    };
  }

  function check(label: string, rows: Rows, seed: number): Tally {
    for (const [i, ps] of rows.parents.entries()) if (ps.includes(-1) || ps.some((p) => p <= i)) throw new Error(`${label}: row ${i} has a parent outside the later rows`);
    const total: Tally = { matches: 0, edges: 0, skips: 0, noEarlier: 0, roots: 0, boundaries: 0, stepMs: 0 };
    const started = performance.now();
    const sets = matchSets(rows, seed);
    for (const { name, match } of sets) {
      const t = prove(`${label} ${name}`, rows, match, seed);
      for (const k of Object.keys(total) as (keyof Tally)[]) total[k] += t[k];
    }
    console.log(`OBSERVATION ${TASK}: ${label}: ${rows.oids.length} rows, ${sets.length} match sets (${sets.map((s) => s.name).join(", ")}); ${total.matches} matches, ${total.edges} reduced edges equal the BFS oracle (${total.skips} skip commits); ${total.noEarlier} show "No earlier matching commit"; ${total.roots} matching roots, ${total.boundaries} matching shallow boundaries; ${Math.round(total.stepMs)} ms in step; ${Math.round(performance.now() - started)} ms with the oracle checks`);
    return total;
  }

  test("every small fixture: the reduced edges equal the BFS oracle, and the settled prefix holds", () => {
    const total: Tally = { matches: 0, edges: 0, skips: 0, noEarlier: 0, roots: 0, boundaries: 0, stepMs: 0 };
    for (const f of buildSmallFixtures(git, "t013")) {
      const t = check(f.name, rowsOf(FIXTURE_ROOT, f.repo), 13);
      for (const k of Object.keys(total) as (keyof Tally)[]) total[k] += t[k];
    }
    // Each case of the oracle shows at least once.
    expect({ edges: total.edges > 0, skips: total.skips > 0, noEarlier: total.noEarlier > 0, roots: total.roots > 0, boundaries: total.boundaries > 0 }).toEqual({ edges: true, skips: true, noEarlier: true, roots: true, boundaries: true });
  }, SMALL_TIMEOUT_MS);

  largeCase(TASK, "H200K: the reduced edges equal the BFS oracle, and the settled prefix holds", H200K, () => {
    check(H200K.name, rowsOf(PERF_CACHE_ROOT, largeFixture(git, H200K, false).repo), 200);
  }, LARGE_TIMEOUT_MS);
});

// Data-model §3: a parent that repeats inside one line gives one edge. Rows 0 to 4: 0 -> 1, 1 -> 2 twice, 2 -> 3 and 4 twice.
test("a repeated parent gives the edges of its distinct parents", () => {
  const edges = (parents: number[][], match: boolean[]) => {
    const graph = new ReducedGraph();
    parents.forEach((ps, row) => graph.step(row, ps, match[row]!));
    return Array.from({ length: graph.edges }, (_, i) => graph.edgeAt(i));
  };
  const repeated = [[1], [2, 2], [3, 4, 3], [], []];
  const distinct = [[1], [2], [3, 4], [], []];
  for (const match of [
    [true, false, true, true, true],
    [true, true, true, false, true],
    [true, false, false, true, false],
  ]) {
    expect(edges(repeated, match)).toEqual(edges(distinct, match));
  }
  expect(edges(repeated, [true, false, true, true, true])).toEqual([
    { from: 0, to: 1, direct: false },
    { from: 1, to: 2, direct: true },
    { from: 1, to: 3, direct: true },
  ]);
});

test("noEarlier refuses a match that is not settled", () => {
  const graph = new ReducedGraph();
  graph.step(0, [1], true);
  // Match 0 waits for row 1.
  expect(graph.settled()).toBe(0);
  expect(() => graph.noEarlier(0)).toThrow(RangeError);
  expect(() => graph.noEarlier(1)).toThrow(RangeError);
  graph.step(1, [], false);
  expect(graph.settled()).toBe(1);
  expect(graph.noEarlier(0)).toBe(true);
});

test("union returns the input that holds the whole union, else the exact merge", () => {
  const u = (a: number[], b: number[]) => union(Uint32Array.from(a), Uint32Array.from(b));
  const big = Uint32Array.of(1, 3, 5, 7);
  expect(union(big, Uint32Array.of(3, 7))).toBe(big);
  expect(union(Uint32Array.of(1, 5), big)).toBe(big);
  expect(union(big, Uint32Array.of(1, 3, 5, 7))).toBe(big);
  const empty = new Uint32Array(0);
  expect(union(big, empty)).toBe(big);
  expect(union(empty, big)).toBe(big);
  expect(union(empty, empty)).toBe(empty);
  expect(Array.from(u([1, 4], [2, 3, 9]))).toEqual([1, 2, 3, 4, 9]);
  expect(Array.from(u([1, 3, 5], [2, 3, 6]))).toEqual([1, 2, 3, 5, 6]);
  expect(Array.from(u([8, 9], [1, 2]))).toEqual([1, 2, 8, 9]);
  expect(u([1, 3, 5], [2, 3, 6]).length).toBe(5);
});

// The `step` and `union` of trunk 86c94756, before the parent range and the early return. They are the oracle for the test below.
// The copy records an edge as a tuple, and `hasParents` replaces the flag bits.
class TrunkReducedGraph {
  private readonly pending = new Map<number, Uint32Array>();
  private readonly childOf = new Map<number, number[]>();
  readonly edges: [number, number, boolean][] = [];
  readonly hasParents: boolean[] = [];
  matches = 0;

  step(commit: number, parents: ArrayLike<number>, match: boolean): void {
    const s = this.pending.get(commit) ?? new Uint32Array(0);
    this.pending.delete(commit);
    let t = s;
    if (match) {
      const q = this.matches++;
      this.hasParents[q] = parents.length > 0;
      const direct = this.childOf.get(commit);
      for (const m of s) this.edges.push([m, q, direct?.includes(m) ?? false]);
      t = Uint32Array.of(q);
    }
    this.childOf.delete(commit);
    if (t.length === 0) return;
    for (let k = 0; k < parents.length; k++) {
      const p = parents[k]!;
      const held = this.pending.get(p);
      this.pending.set(p, held === undefined ? t : trunkUnion(held, t));
      if (match) {
        const children = this.childOf.get(p);
        if (children === undefined) this.childOf.set(p, [t[0]!]);
        else children.push(t[0]!);
      }
    }
  }

  settled(): number {
    let low = this.matches;
    for (const a of this.pending.values()) if (a[0]! < low) low = a[0]!;
    return low;
  }
}

function trunkUnion(a: Uint32Array, b: Uint32Array): Uint32Array {
  const out = new Uint32Array(a.length + b.length);
  let i = 0;
  let j = 0;
  let n = 0;
  while (i < a.length && j < b.length) {
    const x = a[i]!;
    const y = b[j]!;
    out[n++] = x <= y ? x : y;
    if (x <= y) i++;
    if (y <= x) j++;
  }
  while (i < a.length) out[n++] = a[i++]!;
  while (j < b.length) out[n++] = b[j++]!;
  if (n === a.length) return a;
  if (n === b.length) return b;
  return out.slice(0, n);
}

// history-search.ts passes the topology CSR with a parent range. A first-parent view passes a range of one parent.
test("random merge graphs: the CSR parent range gives the edges, the settled prefix, and noEarlier of the trunk step", () => {
  let checked = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const r = rng(seed);
    const rows = 200 + Math.floor(r() * 400);
    // Row IDs are not row numbers, as in the topology table. IDs at or above `rows` are parents that never stream.
    const ids = Array.from({ length: rows + 20 }, (_, i) => i);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    }
    const table: number[] = [];
    const start: number[] = [];
    const end: number[] = [];
    const firstParent = seed % 4 === 0;
    const density = r();
    const trunk = new TrunkReducedGraph();
    const graph = new ReducedGraph();
    for (let row = 0; row < rows; row++) {
      const count = r() < 0.05 ? 0 : r() < 0.25 ? 2 + Math.floor(r() * 3) : 1;
      const parents = Array.from({ length: count }, () => ids[Math.min(rows + 19, row + 1 + Math.floor(r() * r() * 40))]!);
      if (r() < 0.05 && count > 0) parents.push(parents[0]!);
      // Filler IDs around the range must not reach the graph.
      table.push(ids[Math.floor(r() * rows)]!);
      start.push(table.length);
      table.push(...parents);
      end.push(firstParent ? Math.min(start[row]! + 1, table.length) : table.length);
    }
    const csr = Int32Array.from(table);
    let processed = 0;
    while (processed < rows) {
      const stop = Math.min(rows, processed + 1 + Math.floor(r() * 50));
      for (; processed < stop; processed++) {
        const match = r() < density;
        trunk.step(ids[processed]!, table.slice(start[processed]!, end[processed]!), match);
        graph.step(ids[processed]!, csr, match, start[processed]!, end[processed]!);
      }
      expect(graph.matches).toBe(trunk.matches);
      expect(graph.settled()).toBe(trunk.settled());
      expect(Array.from({ length: graph.edges }, (_, i) => graph.edgeAt(i))).toEqual(trunk.edges.map(([from, to, direct]) => ({ from, to, direct })));
    }
    const settled = graph.settled();
    for (let q = 0; q < settled; q++) expect(graph.noEarlier(q)).toBe(trunk.hasParents[q]! && !trunk.edges.some(([from]) => from === q));
    checked += trunk.edges.length;
  }
  expect(checked).toBeGreaterThan(1000);
});
