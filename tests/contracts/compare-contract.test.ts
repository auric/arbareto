// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T010: the feature 016 comparison contract, schema layer only (contract Δ3, Δ5, Δ7; data-model §5, §6).

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import { printOrigin } from "../origin";
import { decodeRequest } from "../../src/contracts/envelope";
import { EXPORTED } from "../../src/contracts/export-schemas";
import { OPERATIONS } from "../../src/contracts/operations";

printOrigin("../../src/contracts/envelope.ts", import.meta.dir);

// The lookups give `undefined` for a missing schema, so each case fails on its own.
const S = EXPORTED as unknown as Record<string, z.ZodType | undefined>;
const decode = (text: string, side: "renderer" | "service") => decodeRequest(new TextEncoder().encode(text), side);
const id = () => crypto.randomUUID();
const A = "a".repeat(40);
const B = "b".repeat(40);
const request = (payload: unknown) => ({
  version: 1,
  sessionId: id(),
  requestId: id(),
  operation: "readCompareChanges",
  repositoryId: id(),
  repositoryGeneration: 3,
  payload,
});
const accepts = (left: unknown, right: unknown) => {
  const text = JSON.stringify(request({ viewId: id(), left, right }));
  const renderer = decode(text, "renderer");
  const service = decode(text, "service");
  expect(service.ok).toBe(renderer.ok);
  return renderer.ok;
};

describe("contract Δ3 readCompareChanges request", () => {
  test("the operation is in the closed list", () => {
    expect(OPERATIONS).toContain("readCompareChanges");
  });

  test("each side pair parses", () => {
    const lefts = [{ kind: "commit", oid: A }, { kind: "branch", ref: "refs/heads/main" }, { kind: "branch", ref: "refs/remotes/origin/main" }, { kind: "head" }];
    const rights = [{ kind: "commit", oid: B }, { kind: "branch", ref: "refs/heads/topic" }, { kind: "working-tree" }];
    for (const left of lefts) for (const right of rights) expect(accepts(left, right)).toBe(true);
  });

  test("head on the right, working-tree on the left, a tag ref, and unknown fields refuse", () => {
    expect(accepts({ kind: "commit", oid: A }, { kind: "head" })).toBe(false);
    expect(accepts({ kind: "working-tree" }, { kind: "commit", oid: B })).toBe(false);
    expect(accepts({ kind: "branch", ref: "refs/tags/v1" }, { kind: "commit", oid: B })).toBe(false);
    expect(accepts({ kind: "branch", ref: "refs/heads/" }, { kind: "commit", oid: B })).toBe(false);
    expect(accepts({ kind: "commit", oid: "A".repeat(40) }, { kind: "working-tree" })).toBe(false);
    expect(accepts({ kind: "head", oid: A }, { kind: "working-tree" })).toBe(false);
    expect(decode(JSON.stringify(request({ viewId: id(), left: { kind: "head" }, right: { kind: "working-tree" }, extra: 1 })), "renderer").ok).toBe(false);
  });
});

describe("contract Δ3 readCompareChanges result and Δ5 CONFLICTED", () => {
  const ok = (value: unknown) => S["read-compare-changes-result"]?.safeParse(value).success ?? false;
  const entry = { fileId: 0, status: "modified", pathBytes: "YS50eHQ=", kind: "file" };
  const listed = { changesId: id(), left: { oid: A, subject: "left" }, right: { oid: B, subject: "right" }, state: "listed", entries: [entry], completeness: { state: "complete" } };

  test("a two-commit listing and a working-tree listing parse", () => {
    expect(ok(listed)).toBe(true);
    expect(ok({ ...listed, right: { workingTree: true } })).toBe(true);
    expect(ok({ ...listed, entries: [], completeness: { state: "limited", code: "OUTPUT_LIMIT", reason: "STATUS_LISTING_RECORDS", shown: 0 } })).toBe(true);
  });

  test("same-commit names one commit on both sides and holds no entry", () => {
    const same = { ...listed, right: { oid: A, subject: "left" }, state: "same-commit", entries: [] };
    expect(ok(same)).toBe(true);
    expect(ok({ ...same, entries: [entry] })).toBe(false);
    expect(ok({ ...same, right: { oid: B, subject: "right" } })).toBe(false);
    expect(ok({ ...same, right: { workingTree: true } })).toBe(false);
    expect(ok({ ...listed, right: { oid: A, subject: "left" } })).toBe(false);
  });

  test("entries keep the 005 record ordinals and the limited count", () => {
    expect(ok({ ...listed, entries: [{ ...entry, fileId: 1 }] })).toBe(false);
    expect(ok({ ...listed, completeness: { state: "limited", code: "OUTPUT_LIMIT", reason: "STATUS_LISTING_RECORDS", shown: 2 } })).toBe(false);
    expect(ok({ ...listed, unknown: 1 })).toBe(false);
  });

  test("CONFLICTED carries only the unmerged count", () => {
    expect(ok({ unmerged: 2 })).toBe(true);
    expect(ok({ unmerged: -1 })).toBe(false);
    expect(ok({ unmerged: 2, reason: "index-mode" })).toBe(false);
  });

  test("UNKNOWN_TARGET names the side and the failed check (contract Δ3, 2026-12-12)", () => {
    for (const side of ["left", "right"]) for (const cause of ["branch-missing", "not-commit", "commit-missing", "unborn-head"]) expect(ok({ side, cause })).toBe(true);
    expect(ok({ side: "both", cause: "branch-missing" })).toBe(false);
    expect(ok({ side: "left", cause: "absent" })).toBe(false);
    expect(ok({ side: "left" })).toBe(false);
    expect(ok({ cause: "branch-missing" })).toBe(false);
    expect(ok({ side: "left", cause: "branch-missing", ref: "refs/heads/x" })).toBe(false);
  });
});

// Contract Δ7: the vector files of this feature.
describe("contract Δ7 vectors", () => {
  const dir = join(import.meta.dir, "..", "vectors");
  const load = (kind: string) =>
    readdirSync(join(dir, kind))
      .filter((name) => name.startsWith("compare-"))
      .map((name) => JSON.parse(readFileSync(join(dir, kind, name), "utf8")) as { schema: string; expected: string; text: string });
  const payloads = (kind: string) =>
    load(kind)
      .filter((v) => v.schema === "renderer-envelope")
      .map((v) => JSON.parse(v.text))
      .filter((t) => t.operation === "readCompareChanges")
      .map((t) => t.payload);

  test("the valid request vectors cover each side pair", () => {
    const pairs = new Set(payloads("valid").map((p) => `${p.left.kind}:${p.right.kind}`));
    for (const left of ["commit", "branch", "head"]) for (const right of ["commit", "branch", "working-tree"]) expect(pairs.has(`${left}:${right}`)).toBe(true);
  });

  test("the invalid request vectors cover each refused side", () => {
    const refused = payloads("invalid");
    expect(refused.some((p) => p.right?.kind === "head")).toBe(true);
    expect(refused.some((p) => p.left?.kind === "working-tree")).toBe(true);
    expect(refused.some((p) => p.left?.ref === "refs/tags/v1" || p.right?.ref === "refs/tags/v1")).toBe(true);
    expect(load("invalid").every((v) => v.expected === "INVALID_REQUEST")).toBe(true);
  });

  test("the result vectors cover listed, same-commit, the working tree, CONFLICTED, and each UNKNOWN_TARGET cause", () => {
    const results = load("valid")
      .filter((v) => v.schema === "read-compare-changes-result")
      .map((v) => JSON.parse(v.text));
    expect(results.some((r) => r.state === "listed" && r.right?.workingTree === true)).toBe(true);
    expect(results.some((r) => r.state === "listed" && r.right?.oid !== undefined)).toBe(true);
    expect(results.some((r) => r.state === "same-commit")).toBe(true);
    expect(results.some((r) => typeof r.unmerged === "number")).toBe(true);
    for (const cause of ["branch-missing", "not-commit", "commit-missing", "unborn-head"]) expect(results.some((r) => r.cause === cause)).toBe(true);
  });
});
