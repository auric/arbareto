// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T022: the feature 015 contract changes (contract Δ1, Δ2, Δ3, Δ7, Δ9; data-model §1, §2, §5, §7, §8).
// T075: the review plans, the `removed` items, the push `remaining`, and the readStashes limit result (data-model §2, §6, §8).

import { describe, expect, test } from "bun:test";
import type { z } from "zod";
import { printOrigin } from "../origin";
import * as channel from "../../src/contracts/channel";
import * as envelope from "../../src/contracts/envelope";
import * as errors from "../../src/contracts/errors";
import { EXPORTED } from "../../src/contracts/export-schemas";
import * as limits from "../../src/contracts/limits";
import * as operations from "../../src/contracts/operations";

printOrigin("../../src/contracts/channel.ts", import.meta.dir);
printOrigin("../../src/contracts/envelope.ts", import.meta.dir);
printOrigin("../../src/contracts/errors.ts", import.meta.dir);
printOrigin("../../src/contracts/operations.ts", import.meta.dir);

const E = errors as unknown as Record<string, readonly string[] | undefined>;
const SCHEMAS = EXPORTED as unknown as Record<string, z.ZodType | undefined>;

const OID = "a".repeat(40);
const OID2 = "b".repeat(40);
const OID256 = "c".repeat(64);
const id = () => crypto.randomUUID();
const ok = (schema: z.ZodType | undefined, value: unknown) => schema?.safeParse(value).success ?? false;
const request = (operation: string, payload: unknown) => ({ version: 1, sessionId: id(), requestId: id(), operation, repositoryId: id(), repositoryGeneration: 3, payload });
const check = (payload: unknown, side: "renderer" | "service" = "renderer") => {
  const result = envelope.validateRequest(request("reviewWorkbench", payload), side);
  return result.ok ? "ok" : result.code;
};
const ACTIONS = ["stash-push", "stash-apply", "stash-pop", "stash-drop", "stash-branch"];

describe("contract Δ1 and Δ7 action lists", () => {
  test("reviewWorkbench gains the five actions, and no operation takes their names", () => {
    expect<readonly string[]>(channel.WORKBENCH_ACTIONS).toEqual(expect.arrayContaining(ACTIONS));
    for (const action of ACTIONS) expect<readonly string[]>(operations.OPERATION_NAMES).not.toContain(action);
    expect(operations.MUTATIONS).toContain("runWorkbench");
  });

  test("each stash run starts a workbench marker that names its action", () => {
    expect<readonly string[]>(channel.WORKBENCH_STARTED_ACTIONS).toEqual(expect.arrayContaining(ACTIONS));
    const started = (action: string) => ({ operationId: id(), repositoryId: id(), kind: "workbench", action, worktreeRoot: "//host/repo", commonDirectory: "//host/repo/.git" });
    for (const action of ACTIONS) expect({ action, ok: ok(channel.StartedCall, started(action)) }).toEqual({ action, ok: true });
    expect(ok(channel.StartedCall, { ...started("stash-pop"), kind: "sync" })).toBe(false);
  });

  test("TRUST_ACTIONS gains stash, and approveTrust takes it", () => {
    expect<readonly string[]>(channel.TRUST_ACTIONS).toContain("stash");
    const approve = envelope.validateRequest({ version: 1, sessionId: id(), requestId: id(), operation: "approveTrust", repositoryId: id(), payload: { action: "stash" } }, "renderer");
    expect(approve.ok).toBe(true);
  });
});

describe("contract Δ2 phases", () => {
  const PHASES = ["stash-push", "stash-apply", "stash-drop"];
  const progress = (phase: string, counters: Record<string, number> = {}) => ({ requestId: id(), operationId: id(), state: "running", phase, counters });

  test("the three phases exist and carry no counter", () => {
    expect<readonly string[]>(operations.PHASES).toEqual(expect.arrayContaining(PHASES));
    for (const phase of PHASES) {
      expect({ phase, ok: ok(operations.ProgressEvent, progress(phase)) }).toEqual({ phase, ok: true });
      expect({ phase, ok: ok(operations.ProgressEvent, progress(phase, { fileIndex: 1 })) }).toEqual({ phase, ok: false });
      expect({ phase, ok: ok(operations.ProgressEvent, progress(phase, { percent: 50 })) }).toEqual({ phase, ok: false });
    }
  });

  test("Pop and Create branch have no phase of their own", () => {
    for (const phase of ["stash-pop", "stash-branch"]) expect<readonly string[]>(operations.PHASES).not.toContain(phase);
    expect<readonly string[]>(operations.PHASES).toContain("branch");
  });
});

describe("contract Δ3 payloads (data-model §5)", () => {
  const push = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({ action: "stash-push", message: null, includeUntracked: false, keepIndex: false, staged: false, ...fields });

  test("stash-push takes a message or null and three flags", () => {
    expect(check(push())).toBe("ok");
    expect(check(push({ message: "WIP parser", includeUntracked: true, keepIndex: true }))).toBe("ok");
    expect(check(push(), "service")).toBe("ok");
    for (const field of ["message", "includeUntracked", "keepIndex", "staged"]) {
      const { [field]: _, ...rest } = push();
      expect({ field, code: check(rest) }).toEqual({ field, code: "INVALID_REQUEST" });
    }
    for (const field of ["includeUntracked", "keepIndex", "staged"]) expect({ field, code: check(push({ [field]: "yes" })) }).toEqual({ field, code: "INVALID_REQUEST" });
    // The renderer sends no path, no position, and no pathspec.
    expect(check(push({ paths: ["a.txt"] }))).toBe("INVALID_REQUEST");
    expect(check(push({ position: 0 }))).toBe("INVALID_REQUEST");
  });

  test("staged needs includeUntracked and keepIndex false (FR-012)", () => {
    expect(check(push({ staged: true }))).toBe("ok");
    expect(check(push({ staged: true, message: "only staged" }))).toBe("ok");
    expect(check(push({ staged: true, includeUntracked: true }))).toBe("INVALID_REQUEST");
    expect(check(push({ staged: true, keepIndex: true }))).toBe("INVALID_REQUEST");
    expect(check(push({ staged: true, includeUntracked: true, keepIndex: true }))).toBe("INVALID_REQUEST");
    expect(check(push({ staged: true, includeUntracked: true }), "service")).toBe("INVALID_REQUEST");
  });

  test("the message is strict UTF-8 of at most MERGE_MESSAGE_BYTES bytes and not blank (FR-013)", () => {
    expect(limits.MERGE_MESSAGE_BYTES).toBe(8 * 1024);
    expect(check(push({ message: "x".repeat(limits.MERGE_MESSAGE_BYTES) }))).toBe("ok");
    expect(check(push({ message: "-x --include-untracked\nsecond line" }))).toBe("ok");
    expect(check(push({ message: "x".repeat(limits.MERGE_MESSAGE_BYTES + 1) }))).toBe("INVALID_REQUEST");
    // 4,097 code points of 2 bytes each: the byte bound refuses.
    expect(check(push({ message: "é".repeat(limits.MERGE_MESSAGE_BYTES / 2 + 1) }))).toBe("INVALID_REQUEST");
    expect(check(push({ message: "é".repeat(limits.MERGE_MESSAGE_BYTES / 2) }))).toBe("ok");
    // The renderer sends null for a blank message.
    for (const message of ["", " ", "\t\r\n ", "a\u0000b", "\ud800"]) expect({ message, code: check(push({ message })) }).toEqual({ message, code: "INVALID_REQUEST" });
  });

  for (const action of ["stash-apply", "stash-pop"]) {
    test(`${action} takes the entry object ID and restoreIndex`, () => {
      const apply = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({ action, stash: OID, restoreIndex: true, ...fields });
      expect(check(apply())).toBe("ok");
      expect(check(apply({ stash: OID256, restoreIndex: false }))).toBe("ok");
      for (const stash of ["a".repeat(39), "A".repeat(40), "a".repeat(41), "stash@{0}", "refs/stash@{0}", 0]) expect({ stash, code: check(apply({ stash })) }).toEqual({ stash, code: "INVALID_REQUEST" });
      for (const field of ["stash", "restoreIndex"]) {
        const { [field]: _, ...rest } = apply();
        expect({ field, code: check(rest) }).toEqual({ field, code: "INVALID_REQUEST" });
      }
      expect(check(apply({ restoreIndex: "true" }))).toBe("INVALID_REQUEST");
      for (const field of ["position", "parents", "path"]) expect({ field, code: check(apply({ [field]: 0 })) }).toEqual({ field, code: "INVALID_REQUEST" });
    });
  }

  test("stash-drop takes only the entry object ID", () => {
    expect(check({ action: "stash-drop", stash: OID })).toBe("ok");
    expect(check({ action: "stash-drop" })).toBe("INVALID_REQUEST");
    expect(check({ action: "stash-drop", stash: "x" })).toBe("INVALID_REQUEST");
    expect(check({ action: "stash-drop", stash: OID, restoreIndex: true })).toBe("INVALID_REQUEST");
    expect(check({ action: "stash-drop", stash: OID, position: 0 })).toBe("INVALID_REQUEST");
  });

  test("stash-branch takes the entry object ID and a name by the 004 branch rules (FR-023)", () => {
    const branch = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({ action: "stash-branch", stash: OID, name: "topic/parser", ...fields });
    expect(check(branch())).toBe("ok");
    expect(check(branch({ name: "x".repeat(255) }))).toBe("ok");
    // The service refuses the other names with `invalid-name` and `reserved-name` (data-model §7).
    expect(check(branch({ name: "-x" }))).toBe("ok");
    for (const name of ["", "x".repeat(256), "é".repeat(128), "a\u0000b", "\ud800", 1]) expect({ name, code: check(branch({ name })) }).toEqual({ name, code: "INVALID_REQUEST" });
    // 0.1.8 (T110): `name: null` is the open review of the Create branch popover.
    expect(check(branch({ name: null }))).toBe("ok");
    expect(check(branch({ name: null }), "service")).toBe("ok");
    for (const field of ["stash", "name"]) {
      const { [field]: _, ...rest } = branch();
      expect({ field, code: check(rest) }).toEqual({ field, code: "INVALID_REQUEST" });
    }
    expect(check(branch({ start: OID2 }))).toBe("INVALID_REQUEST");
    expect(check(branch({ restoreIndex: true }))).toBe("INVALID_REQUEST");
  });
});

// T114: contract Δ3 `runWorkbench` "Run input" and data-model §5 "Run input" (0.1.8, user decision 2026-12-11).
describe("contract Δ3 run input (data-model §5, T114)", () => {
  const run = (fields: Record<string, unknown> = {}, side: "renderer" | "service" = "renderer") => {
    const result = envelope.validateRequest({ version: 1, sessionId: id(), requestId: id(), operation: "runWorkbench", repositoryId: id(), payload: { workbenchToken: id(), start: true, ...fields } }, side);
    return result.ok ? "ok" : result.code;
  };

  test("a run takes no field, a message or null, or a branch name, on both sides", () => {
    for (const side of ["renderer", "service"] as const) {
      for (const fields of [{}, { message: "WIP parser" }, { message: null }, { message: "x".repeat(limits.MERGE_MESSAGE_BYTES) }, { name: "topic/parser" }, { name: "@" }, { name: "x".repeat(255) }]) expect({ side, fields, code: run(fields, side) }).toEqual({ side, fields, code: "ok" });
    }
  });

  test("a run takes at most one field, and each field keeps its review rule", () => {
    for (const side of ["renderer", "service"] as const) {
      expect({ side, code: run({ message: "WIP parser", name: "topic/parser" }, side) }).toEqual({ side, code: "INVALID_REQUEST" });
      expect({ side, code: run({ message: null, name: "topic/parser" }, side) }).toEqual({ side, code: "INVALID_REQUEST" });
    }
    for (const message of ["x".repeat(limits.MERGE_MESSAGE_BYTES + 1), "", " ", "a\u0000b", "\ud800", 1]) expect({ message, code: run({ message }) }).toEqual({ message, code: "INVALID_REQUEST" });
    for (const name of ["", "x".repeat(256), "a\u0000b", "\ud800", null, 1]) expect({ name, code: run({ name }) }).toEqual({ name, code: "INVALID_REQUEST" });
    expect(run({ includeUntracked: true })).toBe("INVALID_REQUEST");
    expect(run({ stash: OID })).toBe("INVALID_REQUEST");
  });

  test("a refusal that the carried field alone causes keeps the review form (WorkbenchInputRefused)", () => {
    const R = envelope.RunWorkbenchResult;
    for (const reason of ["message-size", "invalid-name", "reserved-name", "name-exists"]) expect({ reason, ok: ok(R, { reason }) }).toEqual({ reason, ok: true });
    expect(ok(R, { reason: "name-exists", ref: "refs/heads/topic" })).toBe(true);
    for (const reason of ["message-size", "invalid-name", "reserved-name"]) expect({ reason, ok: ok(R, { reason, ref: "refs/heads/topic" }) }).toEqual({ reason, ok: false });
    for (const reason of ["local-changes", "nothing-to-stash", "untracked-in-way"]) expect({ reason, ok: ok(R, { reason }) }).toEqual({ reason, ok: false });
    expect(ok(R, { reason: "name-exists", ref: "" })).toBe(false);
    expect(ok(R, { reason: "message-size", action: "stash-push" })).toBe(false);
  });
});

describe("contract Δ3 readStashes result (data-model §1, §2)", () => {
  const R = SCHEMAS["read-stashes-result"];
  const entry = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({
    oid: OID,
    position: 0,
    selector: "stash@{0}",
    message: "WIP on main: 1234567 Fix parser",
    invalidUtf8: false,
    time: 1_764_806_400,
    parents: [OID2, "d".repeat(40), "e".repeat(40)],
    author: { name: "A U Thor", email: "author@example.test" },
    ...fields,
  });
  const views = () => ({ working: id(), staged: id(), untracked: id() });
  const list = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({ entries: [entry()], complete: true, views: views(), ...fields });

  test("the export holds the result schema", () => {
    expect(R).toBeDefined();
  });

  test("a list holds the entries, complete, and the three view IDs", () => {
    expect(ok(R, list())).toBe(true);
    expect(ok(R, list({ entries: [] }))).toBe(true);
    expect(ok(R, list({ entries: [entry(), entry({ oid: OID2, position: 1, selector: "stash@{1}" })] }))).toBe(true);
    for (const field of ["entries", "complete", "views"]) {
      const { [field]: _, ...rest } = list();
      expect({ field, ok: ok(R, rest) }).toEqual({ field, ok: false });
    }
    for (const view of ["working", "staged", "untracked"]) {
      expect({ view, ok: ok(R, list({ views: { ...views(), [view]: "x" } })) }).toEqual({ view, ok: false });
      const { [view as "working"]: _, ...rest } = views();
      expect({ view, ok: ok(R, list({ views: rest })) }).toEqual({ view, ok: false });
    }
    expect(ok(R, list({ more: 0 }))).toBe(false);
  });

  test("an OID can show more than once (stash store twice)", () => {
    expect(ok(R, list({ entries: [entry(), entry({ position: 1, selector: "stash@{1}" })] }))).toBe(true);
  });

  test("the list keeps at most REFLOG_SCAN_ENTRIES entries, and complete is false only for a full list", () => {
    expect(limits.REFLOG_SCAN_ENTRIES).toBe(10_000);
    const many = (n: number) => Array.from({ length: n }, (_, i) => entry({ position: i, selector: `stash@{${i}}` }));
    expect(ok(R, list({ entries: many(limits.REFLOG_SCAN_ENTRIES), complete: false }))).toBe(true);
    expect(ok(R, list({ entries: many(limits.REFLOG_SCAN_ENTRIES), complete: true }))).toBe(true);
    expect(ok(R, list({ entries: many(limits.REFLOG_SCAN_ENTRIES + 1), complete: false }))).toBe(false);
    expect(ok(R, list({ entries: many(2), complete: false }))).toBe(false);
    expect(ok(R, list({ entries: [], complete: false }))).toBe(false);
  });

  test("each entry holds the eight facts in their forms", () => {
    expect(ok(R, list({ entries: [entry({ oid: OID256, parents: [OID256, "f".repeat(64)] })] }))).toBe(true);
    // Fewer than 2 parents: not stash-like, but listed (Copy commit ID stays).
    for (const parents of [[], [OID2]]) expect({ parents, ok: ok(R, list({ entries: [entry({ parents })] })) }).toEqual({ parents, ok: true });
    expect(ok(R, list({ entries: [entry({ parents: Array.from({ length: limits.HISTORY_PARENTS_PER_COMMIT }, () => OID2) })] }))).toBe(true);
    expect(ok(R, list({ entries: [entry({ parents: Array.from({ length: limits.HISTORY_PARENTS_PER_COMMIT + 1 }, () => OID2) })] }))).toBe(false);
    // The replacement form of invalid UTF-8 is display text.
    expect(ok(R, list({ entries: [entry({ message: "bad � byte", invalidUtf8: true, author: { name: "�", email: "" } })] }))).toBe(true);
    expect(ok(R, list({ entries: [entry({ message: "" })] }))).toBe(true);
    for (const [field, value] of [
      ["oid", "abc"],
      ["oid", "A".repeat(40)],
      ["position", -1],
      ["position", 1.5],
      ["position", "0"],
      ["selector", ""],
      ["selector", 0],
      ["message", null],
      ["invalidUtf8", "no"],
      ["time", -1],
      ["time", 1.5],
      ["parents", ["x"]],
      ["author", { name: "A" }],
      ["author", { name: "A", email: "a@b", extra: 1 }],
    ] as const) {
      expect({ field, value, ok: ok(R, list({ entries: [entry({ [field]: value })] })) }).toEqual({ field, value, ok: false });
    }
    for (const field of ["oid", "position", "selector", "message", "invalidUtf8", "time", "parents", "author"]) {
      const { [field]: _, ...rest } = entry();
      expect({ field, ok: ok(R, list({ entries: [rest] })) }).toEqual({ field, ok: false });
    }
    expect(ok(R, list({ entries: [entry({ ordinal: 0 })] }))).toBe(false);
  });

  test("STASH_LISTING_BYTES is 8 MiB, the history page bound (data-model §2, plan.md D3)", () => {
    expect(limits.STASH_LISTING_BYTES).toBe(8 * 1024 * 1024);
    expect(limits.STASH_LISTING_BYTES).toBe(limits.HISTORY_PAGE_BYTES);
  });

  test("the limit result takes the parent, listing byte, and diagnostic reasons (data-model §1, §2)", () => {
    for (const reason of ["HISTORY_PARENTS_PER_COMMIT", "STASH_LISTING_BYTES", "UNEXPECTED_DIAGNOSTIC_BYTES_PER_OPERATION"]) expect({ reason, ok: ok(R, { reason }) }).toEqual({ reason, ok: true });
    for (const reason of ["REFLOG_SCAN_ENTRIES", "WORKTREE_RECORDS", "REF_LISTING_BYTES", "", 64]) expect({ reason, ok: ok(R, { reason }) }).toEqual({ reason, ok: false });
    expect(ok(R, {})).toBe(false);
    expect(ok(R, { reason: "HISTORY_PARENTS_PER_COMMIT", entries: [] })).toBe(false);
    expect(ok(R, { ...list(), reason: "HISTORY_PARENTS_PER_COMMIT" })).toBe(false);
  });
});

describe("contract Δ3 review plans (data-model §6)", () => {
  const R = envelope.ReviewWorkbenchResult;
  const token = id();
  const PLANS: Record<string, Record<string, unknown>> = {
    "stash-push": { submodules: false, ignoredReplaced: 0 },
    "stash-apply": { selector: "stash@{0}", message: "WIP on main: 1234567 Fix parser", localChanges: false },
    "stash-pop": { selector: "stash@{1}", message: "", localChanges: true },
    "stash-drop": { selector: "stash@{0}", message: "On main: keep" },
    "stash-branch": { selector: "stash@{2}", message: "WIP on main: 1234567 Fix parser", start: OID2 },
  };
  const reviewed = (action: string, plan: Record<string, unknown> = PLANS[action]!, fields: Record<string, unknown> = {}) => ({ action, plan, workbenchToken: token, ...fields });

  for (const action of ACTIONS) {
    test(`${action} gives its plan as a strict object with a token`, () => {
      const plan = PLANS[action]!;
      expect(ok(R, reviewed(action))).toBe(true);
      expect(ok(R, reviewed(action, { ...plan, position: 0 }))).toBe(false);
      for (const field of Object.keys(plan)) {
        const { [field]: _, ...rest } = plan;
        expect({ field, ok: ok(R, reviewed(action, rest)) }).toEqual({ field, ok: false });
      }
      const { workbenchToken: _, ...untokened } = reviewed(action);
      expect(ok(R, untokened)).toBe(false);
      expect(ok(R, reviewed(action, plan, { workbenchToken: "x" }))).toBe(false);
    });
  }

  test("each plan takes only its own form", () => {
    for (const action of ACTIONS) {
      for (const other of ACTIONS) {
        if (other === action || (["stash-apply", "stash-pop"].includes(action) && ["stash-apply", "stash-pop"].includes(other))) continue;
        expect({ action, other, ok: ok(R, reviewed(action, PLANS[other])) }).toEqual({ action, other, ok: false });
      }
    }
  });

  test("the plan fields take their types", () => {
    const push = PLANS["stash-push"]!;
    expect(ok(R, reviewed("stash-push", { submodules: true, ignoredReplaced: 3 }))).toBe(true);
    for (const [field, value] of [
      ["submodules", 0],
      ["submodules", 1],
      ["ignoredReplaced", -1],
      ["ignoredReplaced", 1.5],
      ["ignoredReplaced", false],
    ] as const) {
      expect({ field, value, ok: ok(R, reviewed("stash-push", { ...push, [field]: value })) }).toEqual({ field, value, ok: false });
    }
    for (const action of ["stash-apply", "stash-pop"]) {
      const plan = PLANS[action]!;
      expect(ok(R, reviewed(action, { ...plan, localChanges: true }))).toBe(true);
      // O-14: a boolean, never a count.
      for (const localChanges of [1, 0, "true", null]) expect({ action, localChanges, ok: ok(R, reviewed(action, { ...plan, localChanges })) }).toEqual({ action, localChanges, ok: false });
    }
    for (const action of ["stash-apply", "stash-pop", "stash-drop", "stash-branch"]) {
      const plan = PLANS[action]!;
      expect(ok(R, reviewed(action, { ...plan, message: "bad � byte" }))).toBe(true);
      for (const [field, value] of [
        ["selector", ""],
        ["selector", null],
        ["message", null],
        ["message", 0],
      ] as const) {
        expect({ action, field, value, ok: ok(R, reviewed(action, { ...plan, [field]: value })) }).toEqual({ action, field, value, ok: false });
      }
    }
    const branch = PLANS["stash-branch"]!;
    expect(ok(R, reviewed("stash-branch", { ...branch, start: OID256 }))).toBe(true);
    for (const start of ["x", "A".repeat(40), null]) expect({ start, ok: ok(R, reviewed("stash-branch", { ...branch, start })) }).toEqual({ start, ok: false });
  });

  test("the nothing-to-stash refusal carries the push plan (O-20)", () => {
    expect(ok(R, { reason: "nothing-to-stash", plan: { submodules: true, ignoredReplaced: 0 } })).toBe(true);
    expect(ok(R, { reason: "nothing-to-stash", plan: { submodules: false, ignoredReplaced: 0 } })).toBe(true);
    expect(ok(R, { reason: "nothing-to-stash" })).toBe(true);
    expect(ok(R, { reason: "nothing-to-stash", plan: { submodules: true } })).toBe(false);
    expect(ok(R, { reason: "nothing-to-stash", plan: { submodules: 1, ignoredReplaced: 0 } })).toBe(false);
    expect(ok(R, { reason: "nothing-to-stash", plan: { submodules: true, ignoredReplaced: 0, tracked: 0 } })).toBe(false);
    expect(ok(R, { reason: "nothing-to-stash", plan: PLANS["stash-drop"] })).toBe(false);
  });
});

describe("contract Δ9 reasons (data-model §7)", () => {
  const R = envelope.ReviewWorkbenchResult;
  const NEW = ["nothing-to-stash", "nothing-staged", "not-stash-like", "stash-duplicate", "local-changes", "staged-changes"];
  const REUSED = ["unborn", "message-size", "limit", "path", "unreadable", "invalid-name", "reserved-name", "name-exists"];

  test("WORKBENCH_UNAVAILABLE_REASONS gains six reasons and keeps the reused ones", () => {
    expect(E.WORKBENCH_UNAVAILABLE_REASONS).toEqual(expect.arrayContaining([...NEW, ...REUSED]));
  });

  test("STALE_REVIEW gains stash-changed, and UNKNOWN_TARGET gains missing-object", () => {
    expect(E.STALE_REVIEW_REASONS).toContain("stash-changed");
    // Feature 013 contract Δ7 adds `path`.
    expect(E.UNKNOWN_TARGET_REASONS).toEqual(["absent", "path", "missing-object"]);
  });

  test("a review refusal names each stash reason", () => {
    for (const reason of [...NEW, ...REUSED.filter((r) => r !== "name-exists"), "stash-changed", "absent", "missing-object"]) {
      expect({ reason, ok: ok(R, { reason }) }).toEqual({ reason, ok: true });
    }
    expect(ok(R, { reason: "name-exists", ref: "refs/heads/topic" })).toBe(true);
    expect(ok(R, { reason: "untracked-only" })).toBe(false);
  });

  test("UNTRACKED_IN_WAY carries the first 100 paths and a count, and CONFLICTED the unmerged count", () => {
    const paths = (n: number) => Array.from({ length: n }, (_, i) => `u${i}.txt`);
    expect(ok(R, { reason: "untracked-in-way", paths: paths(100), more: 7 })).toBe(true);
    expect(ok(R, { reason: "untracked-in-way", paths: paths(101), more: 0 })).toBe(false);
    expect(ok(R, { unmerged: 2 })).toBe(true);
  });

  test("revealPath keeps the absent reason only", () => {
    expect(ok(envelope.RevealPathResult, { reason: "absent" })).toBe(true);
    expect(ok(envelope.RevealPathResult, { reason: "missing-object" })).toBe(false);
  });
});

describe("contract Δ3 run results and the entry states (data-model §8)", () => {
  const R = envelope.RunWorkbenchResult;
  const paths = (n: number) => Array.from({ length: n }, (_, i) => `p${i}.txt`);
  const none = { count: 0, paths: [] };
  const apply = (fields: Record<string, unknown> = {}) => ({ action: "stash-apply", stash: { oid: OID, state: "kept" }, changed: { count: 2, paths: paths(2) }, conflicted: none, retryWithoutIndex: false, ...fields });
  const head = { state: "branch", target: "refs/heads/topic", oid: OID2 };
  const tail = "error: could not restore untracked files from stash\n";
  const removedItem = (oid: string, command: string | null = `& 'git' --no-lazy-fetch -C '//host/repo' stash store '${oid}'`) => ({ oid, command });

  test("a push names the new entry or null, workingUnchanged, and the remaining submodule count (O-19)", () => {
    const run = (fields: Record<string, unknown> = {}) => ({ action: "stash-push", created: OID, selector: "stash@{0}", workingUnchanged: false, remaining: { submodules: 1 }, ...fields });
    expect(ok(R, run())).toBe(true);
    expect(ok(R, run({ remaining: { submodules: 0 } }))).toBe(true);
    expect(ok(R, run({ created: null, selector: null, workingUnchanged: true }))).toBe(true);
    // Plan.md D4 (0.1.8): another writer gives `created` with no selector. No entry gives no selector.
    expect(ok(R, run({ selector: null }))).toBe(true);
    expect(ok(R, run({ created: null, selector: "stash@{0}" }))).toBe(false);
    expect(ok(R, run({ selector: "" }))).toBe(false);
    const { selector: __, ...unnamed } = run();
    expect(ok(R, unnamed)).toBe(false);
    expect(ok(R, run({ outputTail: tail }))).toBe(true);
    expect(ok(R, run({ created: "x" }))).toBe(false);
    expect(ok(R, run({ remaining: {} }))).toBe(false);
    expect(ok(R, run({ remaining: { submodules: -1 } }))).toBe(false);
    expect(ok(R, run({ remaining: { submodules: true } }))).toBe(false);
    expect(ok(R, run({ remaining: { tracked: 0, untracked: 3, submodules: 1 } }))).toBe(false);
    const { workingUnchanged: _, ...rest } = run();
    expect(ok(R, rest)).toBe(false);
  });

  test("Apply keeps the entry: the state kept, or kept with a reason", () => {
    expect(ok(R, apply())).toBe(true);
    for (const state of ["kept-conflicts", "kept-failed-apply"]) expect({ state, ok: ok(R, apply({ stash: { oid: OID, state } })) }).toEqual({ state, ok: true });
    expect(ok(R, apply({ stash: { oid: OID, state: "dropped" } }))).toBe(false);
    expect(ok(R, apply({ stash: { oid: OID, state: "lost" } }))).toBe(false);
    expect(ok(R, apply({ stash: { oid: null, state: "kept" } }))).toBe(false);
    expect(ok(R, apply({ retryWithoutIndex: true, changed: none, outputTail: tail }))).toBe(true);
  });

  test("Pop drops the entry or keeps it with a reason", () => {
    expect(ok(R, apply({ action: "stash-pop", stash: { oid: OID, state: "dropped" }, removed: [removedItem(OID)] }))).toBe(true);
    expect(ok(R, apply({ action: "stash-pop", stash: { oid: OID, state: "kept-stash-changed" }, removed: [] }))).toBe(true);
    expect(ok(R, apply({ action: "stash-pop", stash: { oid: OID, state: "kept" }, removed: [] }))).toBe(false);
  });

  // Data-model §8 (O-15): `dropped` exactly when `removed` holds the reviewed OID.
  const removal: Record<"stash-pop" | "stash-branch", (fields?: Record<string, unknown>) => Record<string, unknown>> = {
    "stash-pop": (fields: Record<string, unknown> = {}) => apply({ action: "stash-pop", stash: { oid: OID, state: "dropped" }, removed: [removedItem(OID)], ...fields }),
    "stash-branch": (fields: Record<string, unknown> = {}) => ({ action: "stash-branch", head, refs: [{ ref: "refs/heads/topic" }], stash: { oid: OID, state: "dropped" }, changed: none, conflicted: none, removed: [removedItem(OID)], ...fields }),
  };
  for (const [action, run] of Object.entries(removal)) {
    test(`${action} names the removed entries, and the state is dropped exactly when the reviewed OID left`, () => {
      expect(ok(R, run())).toBe(true);
      expect(ok(R, run({ removed: [removedItem(OID, null)] }))).toBe(true);
      expect(ok(R, run({ removed: [removedItem(OID2), removedItem(OID)] }))).toBe(true);
      expect(ok(R, run({ stash: { oid: OID, state: "kept-stash-changed" }, removed: [removedItem(OID2, null)] }))).toBe(true);
      expect(ok(R, run({ stash: { oid: OID, state: "kept-stash-changed" }, removed: [] }))).toBe(true);
      expect(ok(R, run({ stash: { oid: OID, state: "kept-conflicts" }, removed: [] }))).toBe(true);
      expect(ok(R, run({ removed: [] }))).toBe(false);
      expect(ok(R, run({ removed: [removedItem(OID2)] }))).toBe(false);
      expect(ok(R, run({ stash: { oid: OID, state: "kept-stash-changed" }, removed: [removedItem(OID)] }))).toBe(false);
      const { removed: _, ...rest } = run();
      expect(ok(R, rest)).toBe(false);
      expect(ok(R, { ...rest, stash: { oid: OID, state: "kept-conflicts" } })).toBe(false);
    });
  }

  test("a removed item holds the OID and the remedy command or null", () => {
    const pop = removal["stash-pop"];
    for (const item of [{ oid: OID }, { command: null }, { oid: "x", command: null }, { oid: OID, command: 1 }, { ...removedItem(OID), text: "run" }, OID]) {
      expect({ item, ok: ok(R, pop({ removed: [item] })) }).toEqual({ item, ok: false });
    }
    expect(ok(R, pop({ removed: Array.from({ length: limits.REFLOG_SCAN_ENTRIES }, () => removedItem(OID)) }))).toBe(true);
    expect(ok(R, pop({ removed: Array.from({ length: limits.REFLOG_SCAN_ENTRIES + 1 }, () => removedItem(OID)) }))).toBe(false);
  });

  test("changed and conflicted hold a count and the first 100 paths", () => {
    expect(ok(R, apply({ changed: { count: 150, paths: paths(100) }, conflicted: { count: 1, paths: paths(1) } }))).toBe(true);
    expect(ok(R, apply({ changed: { count: 101, paths: paths(101) } }))).toBe(false);
    expect(ok(R, apply({ changed: { count: 3, paths: paths(2) } }))).toBe(false);
    expect(ok(R, apply({ conflicted: { count: 1, paths: [""] } }))).toBe(false);
    const { retryWithoutIndex: _, ...rest } = apply();
    expect(ok(R, rest)).toBe(false);
  });

  test("a drop names the removed entries with their remedy and whether the reviewed one left", () => {
    expect(ok(R, { action: "stash-drop", removed: [removedItem(OID)], reviewedRemoved: true })).toBe(true);
    expect(ok(R, { action: "stash-drop", removed: [], reviewedRemoved: false })).toBe(true);
    expect(ok(R, { action: "stash-drop", removed: [removedItem(OID), removedItem(OID2, null)], reviewedRemoved: true, outputTail: tail })).toBe(true);
    expect(ok(R, { action: "stash-drop", removed: [OID], reviewedRemoved: true })).toBe(false);
    expect(ok(R, { action: "stash-drop", removed: [{ oid: "x", command: null }], reviewedRemoved: true })).toBe(false);
    expect(ok(R, { action: "stash-drop", removed: [{ oid: OID }], reviewedRemoved: true })).toBe(false);
    expect(ok(R, { action: "stash-drop", removed: [removedItem(OID)] })).toBe(false);
  });

  // T091, data-model §8: a removed item can name `ref-kept` or `ref-kept-listed`, and Drop, Pop, and Create branch can name the ref locks.
  test("a removed item can carry a ref state, and a run can name 1 to 3 ref locks with the 001 remedy", () => {
    const lock = { path: "//host/repo/.git/refs/stash.lock", remedy: { text: "Remove it." } };
    expect(ok(R, { action: "stash-drop", removed: [{ ...removedItem(OID), state: "ref-kept" }], reviewedRemoved: true, locks: [lock] })).toBe(true);
    expect(ok(R, { action: "stash-drop", removed: [removedItem(OID, null), { oid: OID2, command: null, state: "ref-kept-listed" }], reviewedRemoved: true })).toBe(true);
    expect(ok(R, { action: "stash-drop", removed: [{ ...removedItem(OID), state: "ref-kept-listed" }], reviewedRemoved: true })).toBe(false);
    expect(ok(R, { action: "stash-drop", removed: [{ ...removedItem(OID), state: "ref-gone" }], reviewedRemoved: true })).toBe(false);
    expect(ok(R, { action: "stash-drop", removed: [], reviewedRemoved: false, locks: [] })).toBe(false);
    expect(ok(R, { action: "stash-drop", removed: [], reviewedRemoved: false, locks: [lock, lock, lock, lock] })).toBe(false);
    expect(ok(R, { action: "stash-drop", removed: [], reviewedRemoved: false, locks: [{ path: lock.path }] })).toBe(false);
    expect(ok(R, { action: "stash-branch", head, refs: [], stash: { oid: OID, state: "kept-not-found" }, changed: none, conflicted: none, removed: [], locks: [lock] })).toBe(true);
  });

  test("Create branch names the head, the refs, the entry state, and the apply forms", () => {
    const run = (fields: Record<string, unknown> = {}) => ({ action: "stash-branch", head, refs: [{ ref: "refs/heads/topic" }], stash: { oid: OID, state: "dropped" }, changed: none, conflicted: none, removed: [removedItem(OID)], ...fields });
    expect(ok(R, run())).toBe(true);
    expect(ok(R, run({ stash: { oid: OID, state: "kept-failed-checkout" }, removed: [] }))).toBe(true);
    expect(ok(R, run({ stash: { oid: OID, state: "kept" } }))).toBe(false);
    expect(ok(R, run({ retryWithoutIndex: false }))).toBe(false);
  });

  test("the switch stash keeps its states without kept", () => {
    const sw = (state: string) => ({ action: "switch", head, refs: [], stash: { oid: OID, state }, conflicted: 0 });
    expect(ok(R, sw("kept-failed-apply"))).toBe(true);
    expect(ok(R, sw("kept"))).toBe(false);
  });

  test("a stale run names stash-changed, and an unread run names the action only", () => {
    for (const action of ACTIONS) {
      expect({ action, ok: ok(R, { action, reason: "stash-changed" }) }).toEqual({ action, ok: true });
      expect({ action, ok: ok(R, { action, reason: "revert-changed" }) }).toEqual({ action, ok: false });
      expect({ action, ok: ok(R, { action }) }).toEqual({ action, ok: true });
    }
    expect(ok(R, { action: "delete", reason: "stash-changed" })).toBe(false);
  });
});
