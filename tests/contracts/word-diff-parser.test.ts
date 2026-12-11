// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 016 T016: the porcelain word-diff parser (plan.md D3). The fixtures are Git 2.56 output (research.md R7, OBSERVATION T007).

import { describe, expect, test } from "bun:test";
import { CANONICAL_DIFF_BYTES, CANONICAL_DIFF_LINES } from "../../src/contracts/limits";
import { parseWordDiff } from "../../src/git-service/word-diff-parser";
import { printOrigin } from "../origin";

printOrigin("../../src/git-service/word-diff-parser.ts", import.meta.dir);

const bytes = (s: string) => new Uint8Array(Buffer.from(s, "utf8"));
const PATH = bytes("w.txt");
const HEADER = "diff --git a/w.txt b/w.txt\nindex 1111111..2222222 100644\n--- a/w.txt\n+++ b/w.txt\n";
const MALFORMED = { ok: false, completeness: { state: "failed", code: "MALFORMED_GIT_OUTPUT" } } as const;
const rowsOf = (raw: string) => {
  const r = parseWordDiff(bytes(raw), PATH);
  return r.ok ? r.patch.hunks.map((h) => ({ ranges: [h.oldStart, h.oldCount, h.newStart, h.newCount], rows: h.rows })) : r;
};

describe("parseWordDiff", () => {
  test("the observed joined-line output gives three rows with segments", () => {
    const raw = `${HEADER}@@ -1,3 +1,3 @@\n one \n-two\n+TWO\n  three\n~\n four five \n-removed\n+six\n~\n+added\n  line\n~\n`;
    expect(rowsOf(raw)).toEqual([
      {
        ranges: [1, 3, 1, 3],
        rows: [
          [{ kind: "same", text: "one " }, { kind: "removed", text: "two" }, { kind: "added", text: "TWO" }, { kind: "same", text: " three" }],
          [{ kind: "same", text: "four five " }, { kind: "removed", text: "removed" }, { kind: "added", text: "six" }],
          [{ kind: "added", text: "added" }, { kind: "same", text: " line" }],
        ],
      },
    ]);
  });

  test("empty rows, two hunks, CR bytes, and Unicode keep their text", () => {
    const raw = `${HEADER}@@ -1,3 +1 @@\n a\n~\n~\n~\n@@ -10,2 +8,2 @@\n Привіт \n-світ\n+дім\n \r\n~\n`;
    expect(rowsOf(raw)).toEqual([
      { ranges: [1, 3, 1, 1], rows: [[{ kind: "same", text: "a" }], [], []] },
      { ranges: [10, 2, 8, 2], rows: [[{ kind: "same", text: "Привіт " }, { kind: "removed", text: "світ" }, { kind: "added", text: "дім" }, { kind: "same", text: "\r" }]] },
    ]);
  });

  test("an empty output and a header-only rename are no hunk", () => {
    expect(parseWordDiff(new Uint8Array(), PATH)).toEqual({ ok: true, patch: { header: new Uint8Array(), hunks: [] } });
    const rename = bytes("diff --git a/r.txt b/w.txt\nsimilarity index 97%\nrename from r.txt\nrename to w.txt\nindex 1111111..2222222 100644\n");
    expect(parseWordDiff(rename, PATH, bytes("r.txt"), true).ok).toBe(true);
    expect(parseWordDiff(rename, PATH, bytes("r.txt"), false)).toEqual(MALFORMED);
  });

  test("a first byte other than space, -, +, or ~ gives MALFORMED_GIT_OUTPUT", () => {
    for (const line of ["x word", "\\ No newline at end of file", "~~", ""]) expect({ line, r: parseWordDiff(bytes(`${HEADER}@@ -1 +1 @@\n${line}\n~\n`), PATH) }).toEqual({ line, r: MALFORMED });
  });

  test("a row without its closing ~, a hunk without a row, and a missing final LF give MALFORMED_GIT_OUTPUT", () => {
    expect(parseWordDiff(bytes(`${HEADER}@@ -1 +1 @@\n-a\n+b\n`), PATH)).toEqual(MALFORMED);
    expect(parseWordDiff(bytes(`${HEADER}@@ -1 +1 @@\n`), PATH)).toEqual(MALFORMED);
    expect(parseWordDiff(bytes(`${HEADER}@@ -1 +1 @@\n-a\n~`), PATH)).toEqual(MALFORMED);
  });

  test("the row count stops at the 001 line bound; the byte bound stays", () => {
    const fits = CANONICAL_DIFF_LINES - 5;
    const at = (rows: number) => `${HEADER}@@ -1,${rows} +1,${rows} @@\n${" a\n~\n".repeat(rows)}`;
    expect(parseWordDiff(bytes(at(fits)), PATH).ok).toBe(true);
    expect(parseWordDiff(bytes(at(fits + 1)), PATH)).toEqual({ ok: false, completeness: { state: "limited", code: "OUTPUT_LIMIT", reason: "CANONICAL_DIFF_LINES" } });
    const big = bytes(`${HEADER}@@ -1 +1 @@\n ${"a".repeat(CANONICAL_DIFF_BYTES)}\n~\n`);
    expect(parseWordDiff(big, PATH)).toEqual({ ok: false, completeness: { state: "limited", code: "OUTPUT_LIMIT", reason: "CANONICAL_DIFF_BYTES" } });
  });
});
