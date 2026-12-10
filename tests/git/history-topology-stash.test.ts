// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T035 and T077: the stash filter of the history topology (plan.md D9 steps 3 to 6, spec FR-026, FR-027).

import { describe, expect, test } from "bun:test";
import { HistoryTopology, type StashFilter, type TopologyFailure } from "../../src/git-service/history-topology";
import { printOrigin } from "../origin";

printOrigin("../../src/git-service/history-topology.ts", import.meta.dir);

const W = "a".repeat(40);
const H = "b".repeat(40);
const I = "c".repeat(40);
const U = "d".repeat(40);
const G = "e".repeat(40);
const X = "f".repeat(40);
const TOPOLOGY: TopologyFailure = { code: "HISTORY_CHANGED", reason: "topology" };

const encode = (lines: string[]) => Buffer.from(lines.map((l) => `${l}\n`).join(""), "latin1");
const filtered = (filter: StashFilter) => {
  const t = new HistoryTopology("sha1");
  t.setStashFilter(filter);
  return t;
};
const stashed = () => filtered({ stash: W, hidden: [I, U] });
const table = (t: HistoryTopology) => Array.from({ length: t.rows }, (_, row) => [t.oid(row), ...t.parents(row)].join(" "));

// `rev-list --parents --date-order` of main at H and refs/stash at W, with I and U only reached through W.
const WALK = [`${W} ${H} ${I} ${U}`, `${I} ${H}`, `${U}`, `${H} ${G}`, `${G}`];

describe("line() with the stash filter (plan.md D9 step 4)", () => {
  test("hidden rows add no row, and the W row drops the hidden parents", () => {
    const t = stashed();
    expect(t.push(encode(WALK))).toBeNull();
    expect(t.end()).toBeNull();
    expect(table(t)).toEqual([`${W} ${H}`, `${H} ${G}`, G]);
    expect({ rows: t.rows, compared: t.compared, pending: t.pending, rowOfI: t.rowOf(I), rowOfU: t.rowOf(U) }).toEqual({ rows: 3, compared: 3, pending: 0, rowOfI: -1, rowOfU: -1 });
    // A hidden OID is no parent that Git named, so the failed-read check gets it only through its anchors.
    expect([...t.knownOids()].sort()).toEqual([W, H, G].sort());
  });

  test("a hidden row does not count as streamed, so the stop row counts only shown rows", () => {
    const t = stashed();
    expect(t.push(encode(WALK), 2)).toBeNull();
    expect(table(t)).toEqual([`${W} ${H}`, `${H} ${G}`]);
  });

  test("a re-stream step stays equal over the held rows", () => {
    const t = stashed();
    expect(t.push(encode(WALK.slice(0, 4)))).toBeNull();
    expect(t.rows).toBe(2);
    t.beginStep();
    // Frames that split each line test the partial-line path too.
    const bytes = encode(WALK);
    for (let at = 0; at < bytes.length; at += 7) expect(t.push(bytes.subarray(at, at + 7))).toBeNull();
    expect(t.end()).toBeNull();
    expect({ rows: t.rows, compared: t.compared }).toEqual({ rows: 3, compared: 3 });
    expect(table(t)).toEqual([`${W} ${H}`, `${H} ${G}`, G]);
  });

  test("a hidden OID that another row names gives HISTORY_CHANGED topology, and the line adds no row", () => {
    const t = stashed();
    expect(t.push(encode([`${X} ${I}`]))).toEqual(TOPOLOGY);
    expect(t.rows).toBe(0);
    const after = stashed();
    expect(after.push(encode([`${W} ${H} ${I} ${U}`, `${X} ${U}`]))).toEqual(TOPOLOGY);
    expect(after.rows).toBe(1);
  });

  test("the W row keeps a shown parent 2, and a table without the filter keeps every row", () => {
    const shown = filtered({ stash: W, hidden: [U] });
    expect(shown.push(encode(WALK))).toBeNull();
    expect(shown.end()).toBeNull();
    expect(table(shown)).toEqual([`${W} ${H} ${I}`, `${I} ${H}`, `${H} ${G}`, G]);
    const plain = new HistoryTopology("sha1");
    expect(plain.push(encode(WALK))).toBeNull();
    expect(plain.end()).toBeNull();
    expect(table(plain)).toEqual(WALK);
  });
});

describe("T077: the filter before the first line, and the raw parents of W (plan.md D9 steps 3 and 6)", () => {
  test("a filter set after a parsed line is refused", () => {
    expect(() => new HistoryTopology("sha1").setStashFilter({ stash: W, hidden: [I, U] })).not.toThrow();
    const parsed = new HistoryTopology("sha1");
    expect(parsed.push(encode([`${H} ${G}`]))).toBeNull();
    expect(() => parsed.setStashFilter({ stash: W, hidden: [I, U] })).toThrow();
    // A partial line is a parsed byte too.
    const partial = new HistoryTopology("sha1");
    expect(partial.push(Buffer.from(W.slice(0, 10), "latin1"))).toBeNull();
    expect(() => partial.setStashFilter({ stash: W, hidden: [I, U] })).toThrow();
    // The filter is set once.
    expect(() => stashed().setStashFilter({ stash: W, hidden: [I] })).toThrow();
  });

  test("the W row keeps its raw parents after the filter and after a re-stream step", () => {
    const t = stashed();
    expect(t.push(encode(WALK))).toBeNull();
    expect({ raw: t.rawParents(0), shown: t.parents(0), h: t.rawParents(1) }).toEqual({ raw: [H, I, U], shown: [H], h: [G] });
    t.beginStep();
    expect(t.push(encode(WALK))).toBeNull();
    expect(t.end()).toBeNull();
    expect(t.rawParents(0)).toEqual([H, I, U]);
    // Without a hidden parent, the raw parents are the row parents.
    const open = filtered({ stash: W, hidden: [] });
    expect(open.push(encode([`${W} ${H} ${I}`, `${I} ${H}`, `${H} ${G}`, G]))).toBeNull();
    expect({ raw: open.rawParents(0), shown: open.parents(0) }).toEqual({ raw: [H, I], shown: [H, I] });
  });
});
