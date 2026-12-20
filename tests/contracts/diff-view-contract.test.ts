// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T010: the feature 016 view contracts, schema layer only (contract Δ1, Δ2, Δ5, Δ7; data-model §1, §3, §4).

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import { printOrigin } from "../origin";
import * as envelope from "../../src/contracts/envelope";
import * as errors from "../../src/contracts/errors";
import { EXPORTED } from "../../src/contracts/export-schemas";
import * as limits from "../../src/contracts/limits";

printOrigin("../../src/contracts/envelope.ts", import.meta.dir);

// The module namespaces give `undefined` for a missing export, so each case fails on its own.
const L = limits as unknown as Record<string, number | undefined>;
const E = errors as unknown as Record<string, readonly string[] | undefined>;
const V = envelope as unknown as Record<string, unknown>;
const S = EXPORTED as unknown as Record<string, z.ZodType | undefined>;
const DiffView = () => V.DiffView as z.ZodType | undefined;
const parses = (value: unknown) => DiffView()?.safeParse(value).success ?? false;

describe("contract Δ1 DiffView", () => {
  test("the limits hold the default 3 and the maximum of the 001 line bound", () => {
    expect(L.DIFF_CONTEXT_DEFAULT).toBe(3);
    expect(L.DIFF_CONTEXT_MAX).toBe(limits.CANONICAL_DIFF_LINES);
    expect(L.DIFF_CONTEXT_MAX).toBe(20000);
  });

  test("each whitespace mode and the context bounds parse", () => {
    for (const whitespace of ["all", "eol", "change", "ignore-all"]) expect(parses({ whitespace, context: 3, words: false })).toBe(true);
    for (const context of [0, 1, 20000]) expect(parses({ whitespace: "all", context, words: true })).toBe(true);
  });

  test("out-of-range, fractional, unknown, and extra values refuse", () => {
    expect(DiffView()).toBeDefined();
    for (const bad of [
      { whitespace: "all", context: -1, words: false },
      { whitespace: "all", context: 20001, words: false },
      { whitespace: "all", context: 2.5, words: false },
      { whitespace: "space", context: 3, words: false },
      { whitespace: "all", context: 3, words: "no" },
      { whitespace: "all", context: 3 },
      { whitespace: "all", context: 3, words: false, entireFile: true },
    ])
      expect(parses(bad)).toBe(false);
  });

  test("isDefaultView names only the default view", () => {
    const isDefault = V.isDefaultView as ((v: unknown) => boolean) | undefined;
    expect(isDefault?.({ whitespace: "all", context: 3, words: false })).toBe(true);
    for (const v of [
      { whitespace: "eol", context: 3, words: false },
      { whitespace: "all", context: 2, words: false },
      { whitespace: "all", context: 20000, words: false },
      { whitespace: "all", context: 3, words: true },
    ])
      expect(isDefault?.(v)).toBe(false);
    expect(V.DEFAULT_VIEW).toEqual({ whitespace: "all", context: 3, words: false });
  });
});

describe("contract Δ2 results and Δ5 reason", () => {
  const hunk = { hunkId: crypto.randomUUID(), ordinal: 0, oldStart: 1, oldCount: 1, newStart: 1, newCount: 1, digest: "a".repeat(64) };
  const comparison = {
    comparisonId: crypto.randomUUID(),
    snapshotId: crypto.randomUUID(),
    entryId: crypto.randomUUID(),
    scope: "index-to-worktree",
    completeness: { state: "complete" },
    patch: "",
    hunks: [hunk],
    support: "supported",
    fileAction: "stage",
    remedy: null,
    fileChange: "modified",
  };
  const ok = (value: unknown) => S["read-comparison-result"]?.safeParse(value).success ?? false;
  const rows = [[{ kind: "same", text: "a " }, { kind: "removed", text: "b" }, { kind: "added", text: "c" }]];

  test("a comparison result carries the applied view and the words form", () => {
    expect(ok({ ...comparison, view: { whitespace: "all", context: 3, words: false } })).toBe(true);
    expect(ok({ ...comparison, view: { whitespace: "all", context: 3, words: true }, words: [{ oldStart: 1, oldCount: 1, newStart: 1, newCount: 1, rows }] })).toBe(true);
    // One word hunk per hunk, with equal ranges.
    expect(ok({ ...comparison, view: { whitespace: "all", context: 3, words: true }, words: [{ oldStart: 2, oldCount: 1, newStart: 1, newCount: 1, rows }] })).toBe(false);
    // A words form needs a words view.
    expect(ok({ ...comparison, view: { whitespace: "all", context: 3, words: false }, words: [{ oldStart: 1, oldCount: 1, newStart: 1, newCount: 1, rows }] })).toBe(false);
  });

  test("the whitespace-only state holds no hunk and needs a non-default view", () => {
    const state = { ...comparison, hunks: [], view: { whitespace: "change", context: 3, words: false }, whitespaceOnly: true };
    expect(ok(state)).toBe(true);
    expect(ok({ ...state, hunks: [hunk] })).toBe(false);
    expect(ok({ ...state, view: { whitespace: "all", context: 3, words: false } })).toBe(false);
  });

  test("UNSUPPORTED_COMPARISON gains the reason view-options for workbench reviews", () => {
    expect(E.VIEW_REFUSAL_REASONS).toEqual(["view-options"]);
    expect(S["review-workbench-result"]?.safeParse({ reason: "view-options" }).success).toBe(true);
  });
});

// Contract Δ7: the vector files of this feature.
describe("contract Δ7 vectors", () => {
  const dir = join(import.meta.dir, "..", "vectors");
  const load = (kind: string) =>
    readdirSync(join(dir, kind))
      .filter((name) => name.startsWith("diff-view-"))
      .map((name) => JSON.parse(readFileSync(join(dir, kind, name), "utf8")) as { schema: string; text: string });
  const payloads = (kind: string, operation: string) =>
    load(kind)
      .filter((v) => v.schema === "renderer-envelope")
      .map((v) => JSON.parse(v.text))
      .filter((t) => t.operation === operation)
      .map((t) => t.payload);

  test("the request vectors cover both reads with and without a view and each bound", () => {
    for (const operation of ["readComparison", "readCommitFile"]) {
      expect(payloads("valid", operation).some((p) => p.view === undefined)).toBe(true);
      expect(payloads("valid", operation).some((p) => p.view !== undefined)).toBe(true);
    }
    const contexts = payloads("valid", "readComparison").map((p) => p.view?.context);
    expect(contexts).toEqual(expect.arrayContaining([0, 3, 20000]));
    const refused = [...payloads("invalid", "readComparison"), ...payloads("invalid", "readCommitFile")].map((p) => p.view);
    expect(refused.map((v) => v.context)).toEqual(expect.arrayContaining([-1, 20001]));
    expect(refused.some((v) => v.whitespace === "space")).toBe(true);
    expect(refused.some((v) => Object.keys(v).length > 3)).toBe(true);
  });

  test("the result vectors cover the words form and the whitespace-only state of both reads", () => {
    const results = load("valid").filter((v) => v.schema !== "renderer-envelope");
    for (const schema of ["read-comparison-result", "read-commit-file-result"]) {
      const values = results.filter((v) => v.schema === schema).map((v) => JSON.parse(v.text));
      expect(values.some((r) => r.words !== undefined)).toBe(true);
      expect(values.some((r) => r.whitespaceOnly === true)).toBe(true);
    }
  });
});
