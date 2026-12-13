// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T007: the feature 014 path filter, schema layer only (contract Δ3, Δ5, Δ9, Δ10; data-model §1; plan.md D2). T014 owns the service path checks.

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import * as envelope from "../../src/contracts/envelope";
import * as errors from "../../src/contracts/errors";
import * as limits from "../../src/contracts/limits";

printOrigin("../../src/contracts/envelope.ts", import.meta.dir);
printOrigin("../../src/contracts/errors.ts", import.meta.dir);
printOrigin("../../src/contracts/limits.ts", import.meta.dir);

const L = limits as unknown as Record<string, number | undefined>;
const E = errors as unknown as Record<string, readonly string[] | undefined>;
const id = () => crypto.randomUUID();
const search = (payload: unknown) => {
  const result = envelope.validateRequest({ version: 1, sessionId: id(), requestId: id(), operation: "searchHistory", repositoryId: id(), payload }, "renderer");
  return result.ok ? "ok" : result.code;
};
const paths = (n: number) => Array.from({ length: n }, (_, i) => `src/f${i}.ts`);

describe("contract Δ5 bounds", () => {
  test("the path filter bounds have their contract values", () => {
    expect(L.HISTORY_FILTER_PATHS).toBe(32);
    expect(L.HISTORY_FILTER_PATH_BYTES).toBe(16_384);
  });

  // Plan.md D2: the total keeps the argv below the Windows command line.
  test("the path bytes leave room in the Windows command line", () => {
    expect(L.HISTORY_FILTER_PATH_BYTES!).toBeLessThan(limits.WINDOWS_COMMAND_LINE_UNITS);
  });
});

describe("contract Δ9 reasons", () => {
  // Feature 019 contract Δ6 adds date-range.
  test("UNSUPPORTED_FILTER_TEXT gains path and path-repeat", () => {
    expect([...(E.UNSUPPORTED_FILTER_TEXT_REASONS ?? [])]).toEqual(["line-break", "nul", "quote-end", "length", "path", "path-repeat", "date-range"]);
  });

  test("a searchHistory result takes the new reasons", () => {
    for (const reason of ["path", "path-repeat"]) expect(envelope.SearchHistoryResult.safeParse({ reason }).success).toBe(true);
  });
});

describe("contract Δ3 searchHistory payload", () => {
  test("paths with 1 and 32 items, alone or with text, pass", () => {
    expect(search({ viewId: id(), paths: paths(1) })).toBe("ok");
    expect(search({ viewId: id(), paths: paths(32) })).toBe("ok");
    expect(search({ viewId: id(), text: "fix", paths: paths(2) })).toBe("ok");
    expect(search({ viewId: id(), text: "fix" })).toBe("ok");
  });

  test("no text and no paths, 0 paths, and 33 paths give INVALID_REQUEST", () => {
    expect(search({ viewId: id() })).toBe("INVALID_REQUEST");
    expect(search({ viewId: id(), paths: [] })).toBe("INVALID_REQUEST");
    expect(search({ viewId: id(), paths: paths(33) })).toBe("INVALID_REQUEST");
    expect(search({ viewId: id(), text: "fix", paths: paths(33) })).toBe("INVALID_REQUEST");
  });

  test("a path that is not a string and an unknown field give INVALID_REQUEST", () => {
    for (const bad of [1, null, true, ["a"], { path: "a" }]) expect(search({ viewId: id(), paths: ["a", bad] })).toBe("INVALID_REQUEST");
    expect(search({ viewId: id(), paths: "a" })).toBe("INVALID_REQUEST");
    expect(search({ viewId: id(), paths: ["a"], follow: true })).toBe("INVALID_REQUEST");
  });

  // Data-model §1: the form, repeat, and byte rules belong to the service (reasons `path`, `path-repeat`, `length`), so the schema passes these.
  test("the schema leaves the path form, repeats, and bytes to the service", () => {
    for (const p of ["", "/a", "a/", "a//b", "./a", "a/..", "a\u0000b", "\ud800", "x".repeat(4097)]) expect(search({ viewId: id(), paths: [p] })).toBe("ok");
    expect(search({ viewId: id(), paths: ["a", "a"] })).toBe("ok");
  });
});
