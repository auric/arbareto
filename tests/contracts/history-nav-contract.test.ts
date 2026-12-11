// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T012: the History navigation contracts, schema layer only (contract Δ1 to Δ6). T015 to T019 own the service checks.

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import * as envelope from "../../src/contracts/envelope";
import * as errors from "../../src/contracts/errors";
import { revisionTextRefusal } from "../../src/contracts/filter-text";
import * as limits from "../../src/contracts/limits";
import { OPERATION_NAMES } from "../../src/contracts/operations";

printOrigin("../../src/contracts/envelope.ts", import.meta.dir);
printOrigin("../../src/contracts/limits.ts", import.meta.dir);

const L = limits as unknown as Record<string, number | undefined>;
const id = () => crypto.randomUUID();
const request = (operation: string, payload: unknown, generation = true) => {
  const result = envelope.validateRequest({ version: 1, sessionId: id(), requestId: id(), operation, repositoryId: id(), ...(generation ? { repositoryGeneration: 1 } : {}), payload }, "renderer");
  return result.ok ? "ok" : result.code;
};
const open = (payload: unknown) => request("openHistory", payload);
const search = (payload: unknown) => request("searchHistory", { viewId: id(), ...(payload as object) }, false);
const findRow = (payload: unknown) => request("findHistoryRow", { viewId: id(), mode: "full", prefix: "fix", from: 0, direction: "down", ...(payload as object) }, false);
const refs = (n: number) => Array.from({ length: n }, (_, i) => `refs/heads/b${i}`);

describe("contract Δ6 limits and codes", () => {
  test("the new bounds have their contract values", () => {
    expect([L.HISTORY_SELECTED_REFS, L.HISTORY_SELECTED_REF_BYTES, L.HISTORY_REVISION_TEXT_BYTES, L.HISTORY_FIND_PREFIX_UNITS, L.HISTORY_FIND_PAGE_ROWS, L.HISTORY_NAVIGATION_ENTRIES, L.HISTORY_DATE_MAX_SECONDS]).toEqual([
      10_000, 1024, 1024, 256, 1024, 100, 253_402_300_799,
    ]);
    // 9999-12-31T23:59:59Z.
    expect(Date.UTC(9999, 11, 31, 23, 59, 59) / 1000).toBe(L.HISTORY_DATE_MAX_SECONDS!);
  });

  test("the new codes, the date-range reason, and the field values", () => {
    for (const code of ["REVISION_NOT_RESOLVED", "INVALID_REVISION_TEXT", "DATE_FILTER_UNSUPPORTED"]) expect(errors.ERROR_CODES).toContain(code as errors.ErrorCode);
    expect(errors.UNSUPPORTED_FILTER_TEXT_REASONS).toContain("date-range");
    expect([...errors.FILTER_FIELDS]).toEqual(["author", "committer"]);
    expect(envelope.SearchHistoryResult.safeParse({ reason: "date-range" }).success).toBe(true);
    expect(envelope.SearchHistoryResult.safeParse({ reason: "length", field: "committer" }).success).toBe(true);
    expect(envelope.SearchHistoryResult.safeParse({ reason: "length", field: "subject" }).success).toBe(false);
  });

  test("both new operations are public operations", () => {
    expect(OPERATION_NAMES).toContain("resolveRevision");
    expect(OPERATION_NAMES).toContain("findHistoryRow");
  });
});

describe("contract Δ1 openHistory", () => {
  test("each scope with and without firstParent passes", () => {
    for (const scope of ["all", "current"]) {
      expect(open({ scope })).toBe("ok");
      expect(open({ scope, firstParent: true })).toBe("ok");
    }
    expect(open({ scope: "selected", refs: ["refs/heads/main"], firstParent: false })).toBe("ok");
    expect(open({ scope: "selected", refs: ["refs/remotes/origin/main", "refs/tags/v1.0"] })).toBe("ok");
  });

  test("selected refs: 0, 10,001, a repeat, another namespace, NUL, not well-formed, and 1,025 bytes refuse", () => {
    expect(open({ scope: "selected", refs: refs(10_000) })).toBe("ok");
    for (const bad of [[], refs(10_001), ["refs/heads/a", "refs/heads/a"], ["refs/notes/a"], ["refs/heads/a\u0000b"], ["refs/heads/\ud800"], [`refs/heads/${"x".repeat(1014)}`], ["main"], ["refs/stash"]]) {
      expect(open({ scope: "selected", refs: bad })).toBe("INVALID_REQUEST");
    }
    expect(open({ scope: "selected", refs: [`refs/heads/${"x".repeat(1013)}`] })).toBe("ok");
  });

  test("refs only with selected, and selected only with refs", () => {
    expect(open({ scope: "all", refs: ["refs/heads/a"] })).toBe("INVALID_REQUEST");
    expect(open({ scope: "selected" })).toBe("INVALID_REQUEST");
    expect(open({ scope: "all", firstParent: "yes" })).toBe("INVALID_REQUEST");
  });

  test("the result carries firstParent and missingRefs", () => {
    const base = { viewId: id(), scope: "selected", generation: 1, head: { state: "unborn", target: "refs/heads/main" }, startCount: 0, refsDigest: "a".repeat(64), shallow: false };
    expect(envelope.OpenHistoryResult.safeParse({ ...base, firstParent: true, missingRefs: ["refs/heads/gone"] }).success).toBe(true);
    expect(envelope.OpenHistoryResult.safeParse({ ...base, missingRefs: [] }).success).toBe(false);
  });
});

describe("contract Δ2 searchHistory", () => {
  test("each field alone and combined passes", () => {
    for (const p of [{ author: "a" }, { committer: "c" }, { since: 0 }, { until: limits.HISTORY_DATE_MAX_SECONDS }, { text: "t", paths: ["p"], author: "a", committer: "c", since: 1, until: 2 }]) expect(search(p)).toBe("ok");
  });

  test("no field, since above the maximum, a negative or non-integer bound, and an empty author refuse", () => {
    for (const p of [{}, { since: limits.HISTORY_DATE_MAX_SECONDS + 1 }, { until: -1 }, { since: 1.5 }, { since: "5" }, { author: "" }, { committer: 5 }]) expect(search(p)).toBe("INVALID_REQUEST");
  });

  // Contract Δ2: the date-range and field text checks belong to the service.
  test("since above until passes the schema", () => {
    expect(search({ since: 10, until: 9 })).toBe("ok");
  });
});

describe("contract Δ3 resolveRevision", () => {
  test("the schema takes any text; the service checks give the reasons", () => {
    for (const text of ["", "a\nb", "x".repeat(2000), "main"]) expect(request("resolveRevision", { text }, false)).toBe("ok");
    expect(request("resolveRevision", {}, false)).toBe("INVALID_REQUEST");
    expect(request("resolveRevision", { text: 1 }, false)).toBe("INVALID_REQUEST");
  });

  test("the text checks", () => {
    const cases: [string, string | null][] = [
      ["", "length"],
      ["\ud800", "length"],
      ["a\nb", "line-break"],
      ["a\rb", "line-break"],
      ["a\u0000b", "nul"],
      ["x".repeat(1024), null],
      ["x".repeat(1025), "length"],
      [" main ", null],
      ["-x", null],
    ];
    for (const [text, reason] of cases) expect({ text: text.slice(0, 6), reason: revisionTextRefusal(text, limits.HISTORY_REVISION_TEXT_BYTES) }).toEqual({ text: text.slice(0, 6), reason: reason as ReturnType<typeof revisionTextRefusal> });
  });

  test("the result is an OID or a reason", () => {
    expect(envelope.ResolveRevisionResult.safeParse({ oid: "a".repeat(40) }).success).toBe(true);
    expect(envelope.ResolveRevisionResult.safeParse({ reason: "nul" }).success).toBe(true);
    expect(envelope.ResolveRevisionResult.safeParse({ oid: "main" }).success).toBe(false);
  });
});

describe("contract Δ5 findHistoryRow", () => {
  test("prefix bounds, from, direction, and searchId in filter mode", () => {
    expect(findRow({ prefix: "x".repeat(256) })).toBe("ok");
    expect(findRow({ mode: "filter", searchId: id() })).toBe("ok");
    for (const p of [{ prefix: "" }, { prefix: "x".repeat(257) }, { prefix: "a\u0000" }, { prefix: "a\n" }, { prefix: "a\r" }, { from: -1 }, { from: limits.HISTORY_VIEW_COMMITS }, { direction: "left" }, { mode: "filter" }]) {
      expect(findRow(p)).toBe("INVALID_REQUEST");
    }
  });

  test("the result is found, none, or a refusal", () => {
    expect(envelope.FindHistoryRowResult.safeParse({ target: "found", row: 3, wrapped: false }).success).toBe(true);
    expect(envelope.FindHistoryRowResult.safeParse({ target: "none", searched: 10, complete: false }).success).toBe(true);
    expect(envelope.FindHistoryRowResult.safeParse({ target: "found", row: -1, wrapped: false }).success).toBe(false);
  });
});
