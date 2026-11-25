// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T056: the feature 012 forward-direction contract changes (contract Δ1 to Δ3, Δ10; data-model §1, §7, §9).

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import { printOrigin } from "../origin";
import * as channel from "../../src/contracts/channel";
import * as envelope from "../../src/contracts/envelope";
import * as limits from "../../src/contracts/limits";
import * as operations from "../../src/contracts/operations";
import { WORKBENCH_TRUST } from "../../src/frontend/trust/ask";

printOrigin("../../src/contracts/channel.ts", import.meta.dir);
printOrigin("../../src/contracts/envelope.ts", import.meta.dir);
printOrigin("../../src/frontend/trust/ask.ts", import.meta.dir);

const OID = "a".repeat(40);
const OID2 = "b".repeat(40);
const id = () => crypto.randomUUID();
const b64 = (text: string) => Buffer.from(text).toString("base64");
const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;
const request = (operation: string, payload: unknown) => ({ version: 1, sessionId: id(), requestId: id(), operation, repositoryId: id(), repositoryGeneration: 3, payload });
const check = (payload: unknown) => {
  const result = envelope.validateRequest(request("reviewWorkbench", payload), "renderer");
  return result.ok ? "ok" : result.code;
};
const ACTIONS = ["history-cherry-pick-files", "history-reset-to-commit-files", "history-cherry-pick-lines"];
const FILE_ACTIONS = ["history-cherry-pick-files", "history-reset-to-commit-files"];
const ordinals = (n: number) => Array.from({ length: n }, (_, i) => i);

describe("contract Δ1 and Δ2 operations, markers, and trust", () => {
  test("no new operation name, and reviewWorkbench gains the three forward actions", () => {
    for (const action of ACTIONS) expect<readonly string[]>(operations.OPERATION_NAMES).not.toContain(action);
    expect<readonly string[]>(channel.WORKBENCH_ACTIONS).toEqual(expect.arrayContaining(ACTIONS));
  });

  test("no new marker action: a forward run holds the 008 marker", () => {
    for (const action of ACTIONS) expect<readonly string[]>(channel.WORKBENCH_STARTED_ACTIONS).not.toContain(action);
    expect<readonly string[]>(channel.WORKBENCH_STARTED_ACTIONS).toEqual(expect.arrayContaining(["revert-files", "revert-lines"]));
  });

  test("the forward actions have no trust class (contract Δ7)", () => {
    const trust = WORKBENCH_TRUST as Record<string, unknown>;
    for (const action of ACTIONS) expect({ action, has: Object.hasOwn(trust, action), trust: trust[action] }).toEqual({ action, has: true, trust: null });
  });
});

describe("contract Δ3 payloads (data-model §1)", () => {
  const snapshotId = id();
  const changesId = id();

  for (const action of FILE_ACTIONS) {
    test(`${action} takes 1 to 10,000 unique file IDs of one listing and no direction`, () => {
      const files = (fileIds: unknown, fields: Record<string, unknown> = {}) => ({ action, snapshotId, changesId, fileIds, ...fields });
      expect(check(files([0]))).toBe("ok");
      expect(check(files([7, 3, limits.STATUS_LISTING_RECORDS - 1]))).toBe("ok");
      expect(check(files(ordinals(limits.MULTI_FILE_ACTION_FILES)))).toBe("ok");
      expect(check(files([]))).toBe("INVALID_REQUEST");
      expect(check(files(ordinals(limits.MULTI_FILE_ACTION_FILES + 1)))).toBe("INVALID_REQUEST");
      expect(check(files([4, 4]))).toBe("INVALID_REQUEST");
      for (const wrong of [-1, 1.5, limits.STATUS_LISTING_RECORDS, "0", id()]) expect({ wrong, code: check(files([wrong])) }).toEqual({ wrong, code: "INVALID_REQUEST" });
      for (const field of ["snapshotId", "changesId"]) expect(check(files([0], { [field]: "x" }))).toBe("INVALID_REQUEST");
      expect(check({ action, snapshotId, fileIds: [0] })).toBe("INVALID_REQUEST");
      for (const extra of [{ direction: "forward" }, { paths: [b64("a.txt")] }, { commit: OID }, { entryIds: [id()] }]) {
        expect({ extra, code: check(files([0], extra)) }).toEqual({ extra, code: "INVALID_REQUEST" });
      }
    });
  }

  test("history-cherry-pick-lines takes the file, the patch, a hunk ordinal of at least 0, and optional ascending line ordinals", () => {
    const lines = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({ action: "history-cherry-pick-lines", snapshotId, changesId, fileId: 2, patchId: id(), hunk: 0, ...fields });
    expect(check(lines())).toBe("ok");
    expect(check(lines({ hunk: 41, lines: [1, 3, 4] }))).toBe("ok");
    for (const hunk of [-1, 1.5, "0", null]) expect({ hunk, code: check(lines({ hunk })) }).toEqual({ hunk, code: "INVALID_REQUEST" });
    for (const wrong of [[], [3, 1], [2, 2], [0], [1.5], [limits.CANONICAL_DIFF_LINES + 1]]) expect({ wrong, code: check(lines({ lines: wrong })) }).toEqual({ wrong, code: "INVALID_REQUEST" });
    for (const field of ["patchId", "hunk", "fileId", "changesId", "snapshotId"]) {
      const { [field]: _, ...rest } = lines();
      expect({ field, code: check(rest) }).toEqual({ field, code: "INVALID_REQUEST" });
    }
    for (const extra of [{ direction: "forward" }, { path: b64("a.txt") }, { fileIds: [2] }, { hunkId: id() }]) {
      expect({ extra, code: check(lines(extra)) }).toEqual({ extra, code: "INVALID_REQUEST" });
    }
  });
});

describe("contract Δ3 plans (data-model §7)", () => {
  const R = envelope.ReviewWorkbenchResult;
  const reviewed = (action: string, plan: unknown) => ok(R, { action, plan, workbenchToken: id() });
  const paths = (n: number) => Array.from({ length: n }, (_, i) => b64(`p${i}`));
  const head = { commit: OID, base: OID2, parent: null, outside: false };
  const filesPlan = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({ ...head, count: 4, paths: paths(4), added: 1, deleted: 1, renamed: 1, unchanged: 1, ...fields });
  const linesPlan = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({ ...head, fileBytes: b64("src/a.txt"), lines: 2, ...fields });
  const commitPlan = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({ ...head, count: 3, paths: paths(3), deleted: 1, renamed: 1, unchanged: 1, local: { count: 1, paths: paths(1) }, ...fields });
  const resetPlan = { ...head, count: 3, paths: paths(3), added: 1, renamed: 1, local: { count: 1, paths: paths(1) }, later: { count: 0, paths: [] } };

  test("each forward plan names the commit, the base, the parent number of a merge or null, and outside", () => {
    for (const [action, plan] of [
      ["history-cherry-pick-files", filesPlan],
      ["history-reset-to-commit-files", commitPlan],
      ["history-cherry-pick-lines", linesPlan],
    ] as const) {
      expect({ action, ok: reviewed(action, plan()) }).toEqual({ action, ok: true });
      for (const parent of [1, 2, limits.HISTORY_PARENTS_PER_COMMIT]) expect({ action, parent, ok: reviewed(action, plan({ parent, outside: true })) }).toEqual({ action, parent, ok: true });
      for (const parent of [0, -1, 1.5, limits.HISTORY_PARENTS_PER_COMMIT + 1]) expect({ action, parent, ok: reviewed(action, plan({ parent })) }).toEqual({ action, parent, ok: false });
      for (const field of ["commit", "base"]) expect({ action, field, ok: reviewed(action, plan({ [field]: "abc" })) }).toEqual({ action, field, ok: false });
      for (const field of ["commit", "base", "parent", "outside"]) {
        const { [field]: _, ...rest } = plan();
        expect({ action, field, ok: reviewed(action, rest) }).toEqual({ action, field, ok: false });
      }
    }
  });

  test("a cherry-pick files plan reuses the revert files plan rules", () => {
    expect(reviewed("history-cherry-pick-files", filesPlan({ count: 25, paths: paths(20) }))).toBe(true);
    expect(reviewed("history-cherry-pick-files", filesPlan({ count: 1, paths: paths(1), added: 0, deleted: 0, renamed: 0, unchanged: 0 }))).toBe(true);
    expect(reviewed("history-cherry-pick-files", filesPlan({ count: 25, paths: paths(21) }))).toBe(false);
    expect(reviewed("history-cherry-pick-files", filesPlan({ paths: paths(3) }))).toBe(false);
    expect(reviewed("history-cherry-pick-files", filesPlan({ added: 2, deleted: 2 }))).toBe(false);
    expect(reviewed("history-cherry-pick-files", filesPlan({ unchanged: 4 }))).toBe(false);
  });

  test("a reset-to-commit plan gives the count, the first 20 paths, the deleted, renamed, and unchanged counts, and the local list", () => {
    expect(reviewed("history-reset-to-commit-files", commitPlan({ count: 25, paths: paths(20), local: { count: 30, paths: paths(20) } }))).toBe(true);
    expect(reviewed("history-reset-to-commit-files", commitPlan({ count: 1, paths: paths(1), deleted: 0, renamed: 0, unchanged: 0, local: { count: 0, paths: [] } }))).toBe(true);
    expect(reviewed("history-reset-to-commit-files", commitPlan({ deleted: 2, renamed: 2 }))).toBe(false);
    expect(reviewed("history-reset-to-commit-files", commitPlan({ unchanged: 3 }))).toBe(false);
    expect(reviewed("history-reset-to-commit-files", commitPlan({ count: 25, paths: paths(19) }))).toBe(false);
    expect(reviewed("history-reset-to-commit-files", commitPlan({ count: 0, paths: [], deleted: 0, renamed: 0, unchanged: 0 }))).toBe(false);
    expect(reviewed("history-reset-to-commit-files", commitPlan({ count: limits.MULTI_FILE_ACTION_FILES + 1, paths: paths(20) }))).toBe(false);
    for (const local of [{ count: 30, paths: paths(21) }, { count: 3, paths: paths(2) }, { count: 1, paths: [""] }, { count: 1, paths: paths(1), more: 0 }]) {
      expect({ local, ok: reviewed("history-reset-to-commit-files", commitPlan({ local })) }).toEqual({ local, ok: false });
    }
    for (const field of ["count", "paths", "deleted", "renamed", "unchanged", "local"]) {
      const { [field]: _, ...rest } = commitPlan();
      expect({ field, ok: reviewed("history-reset-to-commit-files", rest) }).toEqual({ field, ok: false });
    }
    // Action 4 creates nothing that the plan counts, and `later` stays internal (data-model §5.5).
    expect(reviewed("history-reset-to-commit-files", commitPlan({ added: 0 }))).toBe(false);
    expect(reviewed("history-reset-to-commit-files", commitPlan({ later: { count: 0, paths: [] } }))).toBe(false);
  });

  test("a cherry-pick lines plan reuses the revert lines plan rules", () => {
    expect(reviewed("history-cherry-pick-lines", linesPlan({ lines: null }))).toBe(true);
    expect(reviewed("history-cherry-pick-lines", linesPlan({ lines: limits.CANONICAL_DIFF_LINES }))).toBe(true);
    expect(reviewed("history-cherry-pick-lines", linesPlan({ lines: 0 }))).toBe(false);
    expect(reviewed("history-cherry-pick-lines", linesPlan({ fileBytes: "" }))).toBe(false);
  });

  test("each plan belongs to its own action", () => {
    expect(reviewed("history-cherry-pick-files", commitPlan())).toBe(false);
    expect(reviewed("history-cherry-pick-files", linesPlan())).toBe(false);
    expect(reviewed("history-reset-to-commit-files", filesPlan())).toBe(false);
    expect(reviewed("history-reset-to-commit-files", resetPlan)).toBe(false);
    expect(reviewed("history-reset-files", commitPlan())).toBe(false);
    expect(reviewed("history-cherry-pick-lines", filesPlan())).toBe(false);
  });
});

describe("contract Δ3 run result (data-model §9)", () => {
  const R = envelope.RunWorkbenchResult;
  const COUNTS = { reverted: 0, "unstaged-only": 0, "not-changed": 0, "changed-outside": 0, "not-started": 0 };
  type Outcome = keyof typeof COUNTS;
  const countsOf = (files: { outcome: string }[]) => files.reduce((c, f) => ({ ...c, [f.outcome]: c[f.outcome as Outcome] + 1 }), { ...COUNTS, reverted: files.length === 0 ? 1 : 0 });
  const run = (fields: Record<string, unknown> = {}) => ({ action: "history-cherry-pick-files", counts: countsOf((fields.files ?? []) as { outcome: string }[]), files: [], foldersCreated: [], index: "published", ...fields });

  test("a forward run lists files by fileId and refuses entryId items", () => {
    for (const action of ACTIONS) {
      expect({ action, ok: ok(R, run({ action })) }).toEqual({ action, ok: true });
      expect({ action, ok: ok(R, run({ action, files: [{ fileId: 3, outcome: "changed-outside" }] })) }).toEqual({ action, ok: true });
      expect({ action, ok: ok(R, run({ action, files: [{ entryId: id(), outcome: "not-started" }] })) }).toEqual({ action, ok: false });
    }
    const files = [
      { fileId: 0, outcome: "not-changed", code: "refused", reason: "read-only" },
      { fileId: 5, outcome: "unstaged-only", code: "error", reason: "disk-full" },
    ];
    expect(ok(R, run({ files, foldersCreated: [b64("new")] }))).toBe(true);
    expect(ok(R, run({ action: "history-reset-to-commit-files", files, index: "none", reason: "revert-changed" }))).toBe(true);
  });

  test("a forward line run counts exactly one file", () => {
    expect(ok(R, run({ action: "history-cherry-pick-lines", counts: { ...COUNTS, reverted: 2 } }))).toBe(false);
    expect(ok(R, run({ action: "history-cherry-pick-lines", files: [{ fileId: 0, outcome: "not-changed" }, { fileId: 1, outcome: "not-changed" }] }))).toBe(false);
    expect(ok(R, run({ action: "history-cherry-pick-files", counts: { ...COUNTS, reverted: 2 } }))).toBe(true);
  });

  test("a stale forward run names revert-changed, and an unread forward run names the action only", () => {
    for (const action of ACTIONS) {
      expect({ action, ok: ok(R, { action, reason: "revert-changed" }) }).toEqual({ action, ok: true });
      expect({ action, ok: ok(R, { action, reason: "files-changed" }) }).toEqual({ action, ok: false });
      expect({ action, ok: ok(R, { action }) }).toEqual({ action, ok: true });
    }
  });
});

// Contract Δ10: `src-tauri/src/schema.rs` reads the same vector files.
describe("contract Δ10 vectors", () => {
  const ROOT = join(import.meta.dir, "..", "vectors");
  const read = (kind: "valid" | "invalid") =>
    readdirSync(join(ROOT, kind))
      .filter((name) => name.startsWith("history-pick-") && name.endsWith(".json"))
      .map((name) => ({ name, ...(JSON.parse(readFileSync(join(ROOT, kind, name), "utf8")) as { schema: string; text: string; expected: string }) }))
      .map((v) => ({ ...v, value: JSON.parse(v.text) as Record<string, unknown> }));
  const valid = read("valid");
  const invalid = read("invalid");
  const of = (list: typeof valid, schema: string) => list.filter((v) => v.schema === schema).map((v) => v.value);
  const payloads = (list: typeof valid) => of(list, "renderer-envelope").map((v) => v.payload as Record<string, unknown>);

  test("each forward payload, plan, and run result has a valid vector", () => {
    expect(payloads(valid).map((p) => p.action)).toEqual(expect.arrayContaining(ACTIONS));
    expect(of(valid, "review-workbench-result").map((v) => v.action)).toEqual(expect.arrayContaining(ACTIONS));
    expect(of(valid, "run-workbench-result").map((v) => v.action)).toEqual(expect.arrayContaining(ACTIONS));
  });

  test("the invalid vectors hold a direction field, a reset-to-commit plan with later, and a line run with two files", () => {
    expect(payloads(invalid).some((p) => ACTIONS.includes(p.action as string) && Object.hasOwn(p, "direction"))).toBe(true);
    expect(of(invalid, "review-workbench-result").some((v) => v.action === "history-reset-to-commit-files" && Object.hasOwn(v.plan as object, "later"))).toBe(true);
    expect(of(invalid, "run-workbench-result").some((v) => v.action === "history-cherry-pick-lines")).toBe(true);
    for (const v of invalid) expect({ name: v.name, expected: v.expected }).toEqual({ name: v.name, expected: "INVALID_REQUEST" });
  });
});
