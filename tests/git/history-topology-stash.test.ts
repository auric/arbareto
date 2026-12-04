// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T035: the stash filter of the history topology (plan.md D9 steps 3 and 4, spec FR-026, FR-027).

import { describe, expect, test } from "bun:test";
import { HistoryTopology, type TopologyFailure } from "../../src/git-service/history-topology";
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
const stashed = () => new HistoryTopology("sha1", { stash: W, hidden: [I, U] });
const table = (t: HistoryTopology) => Array.from({ length: t.rows }, (_, row) => [t.oid(row), ...t.parents(row)].join(" "));

// `rev-list --parents --date-order` of main at H and refs/stash at W, with I and U only reached through W.
const WALK = [`${W} ${H} ${I} ${U}`, `${I} ${H}`, `${U}`, `${H} ${G}`, `${G}`];

describe("line() with the stash filter (plan.md D9 step 3)", () => {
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
    const shown = new HistoryTopology("sha1", { stash: W, hidden: [U] });
    expect(shown.push(encode(WALK))).toBeNull();
    expect(shown.end()).toBeNull();
    expect(table(shown)).toEqual([`${W} ${H} ${I}`, `${I} ${H}`, `${H} ${G}`, G]);
    const plain = new HistoryTopology("sha1");
    expect(plain.push(encode(WALK))).toBeNull();
    expect(plain.end()).toBeNull();
    expect(table(plain)).toEqual(WALK);
  });
});
