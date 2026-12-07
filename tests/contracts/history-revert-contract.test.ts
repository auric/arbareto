// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T006: the feature 012 contract changes (contract Δ1 to Δ3, Δ9, Δ10; data-model §1, §7, §8, §9).

import { describe, expect, test } from "bun:test";
import type { z } from "zod";
import { printOrigin } from "../origin";
import * as channel from "../../src/contracts/channel";
import * as envelope from "../../src/contracts/envelope";
import * as errors from "../../src/contracts/errors";
import * as limits from "../../src/contracts/limits";
import * as operations from "../../src/contracts/operations";

printOrigin("../../src/contracts/channel.ts", import.meta.dir);
printOrigin("../../src/contracts/envelope.ts", import.meta.dir);
printOrigin("../../src/contracts/errors.ts", import.meta.dir);

const E = errors as unknown as Record<string, readonly string[] | undefined>;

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
const ACTIONS = ["history-revert-files", "history-reset-files", "history-revert-lines"];
const FILE_ACTIONS = ["history-revert-files", "history-reset-files"];
const ordinals = (n: number) => Array.from({ length: n }, (_, i) => i);

describe("contract Δ1 and Δ2 operations and markers", () => {
  test("no new operation name, and MUTATIONS keeps runWorkbench", () => {
    for (const action of ACTIONS) expect<readonly string[]>(operations.OPERATION_NAMES).not.toContain(action);
    expect(operations.MUTATIONS).toContain("runWorkbench");
  });

  test("reviewWorkbench gains the three actions", () => {
    expect<readonly string[]>(channel.WORKBENCH_ACTIONS).toEqual(expect.arrayContaining(ACTIONS));
  });

  test("no new marker action: a 012 run holds the 008 marker", () => {
    for (const action of ACTIONS) expect<readonly string[]>(channel.WORKBENCH_STARTED_ACTIONS).not.toContain(action);
    expect<readonly string[]>(channel.WORKBENCH_STARTED_ACTIONS).toEqual(expect.arrayContaining(["revert-files", "revert-lines"]));
  });
});

describe("contract Δ3 payloads (data-model §1)", () => {
  const snapshotId = id();
  const changesId = id();

  for (const action of FILE_ACTIONS) {
    test(`${action} takes 1 to 10,000 unique file IDs of one listing`, () => {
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
      // The renderer sends no path, no object ID, and no count.
      expect(check(files([0], { paths: [b64("a.txt")] }))).toBe("INVALID_REQUEST");
      expect(check(files([0], { commit: OID }))).toBe("INVALID_REQUEST");
      expect(check(files([0], { entryIds: [id()] }))).toBe("INVALID_REQUEST");
    });
  }

  test("history-revert-lines takes the file, the patch, a hunk ordinal of at least 0, and optional ascending line ordinals", () => {
    const lines = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({ action: "history-revert-lines", snapshotId, changesId, fileId: 2, patchId: id(), hunk: 0, ...fields });
    expect(check(lines())).toBe("ok");
    expect(check(lines({ hunk: 41 }))).toBe("ok");
    expect(check(lines({ lines: [1, 3, 4] }))).toBe("ok");
    for (const hunk of [-1, 1.5, "0", null]) expect({ hunk, code: check(lines({ hunk })) }).toEqual({ hunk, code: "INVALID_REQUEST" });
    for (const wrong of [[], [3, 1], [2, 2], [0], [1.5], [limits.CANONICAL_DIFF_LINES + 1]]) expect({ wrong, code: check(lines({ lines: wrong })) }).toEqual({ wrong, code: "INVALID_REQUEST" });
    for (const field of ["snapshotId", "changesId", "patchId"]) expect(check(lines({ [field]: "x" }))).toBe("INVALID_REQUEST");
    for (const fileId of [-1, limits.STATUS_LISTING_RECORDS, "2"]) expect(check(lines({ fileId }))).toBe("INVALID_REQUEST");
    for (const field of ["patchId", "hunk", "fileId", "changesId"]) {
      const { [field]: _, ...rest } = lines();
      expect({ field, code: check(rest) }).toEqual({ field, code: "INVALID_REQUEST" });
    }
    expect(check(lines({ path: b64("a.txt") }))).toBe("INVALID_REQUEST");
    expect(check(lines({ fileIds: [2] }))).toBe("INVALID_REQUEST");
    expect(check(lines({ hunkId: id() }))).toBe("INVALID_REQUEST");
  });

  test("the 008 payloads keep their forms", () => {
    expect(check({ action: "revert-files", snapshotId, entryIds: [id()] })).toBe("ok");
    expect(check({ action: "revert-files", snapshotId, changesId, fileIds: [0] })).toBe("INVALID_REQUEST");
  });
});

describe("contract Δ3 plans (data-model §7)", () => {
  const R = envelope.ReviewWorkbenchResult;
  const reviewed = (action: string, plan: unknown) => ok(R, { action, plan, workbenchToken: id() });
  const paths = (n: number) => Array.from({ length: n }, (_, i) => b64(`p${i}`));
  const head = { commit: OID, base: OID2, parent: null, outside: false };
  const filesPlan = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({ ...head, count: 4, paths: paths(4), added: 1, deleted: 1, renamed: 1, unchanged: 1, ...fields });
  const resetPlan = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({ ...head, count: 3, paths: paths(3), added: 1, renamed: 1, local: { count: 1, paths: paths(1) }, later: { count: 0, paths: [] }, ...fields });
  const linesPlan = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({ ...head, fileBytes: b64("src/a.txt"), lines: 2, ...fields });

  test("each plan names the commit, the base, the parent number of a merge or null, and outside", () => {
    for (const [action, plan] of [
      ["history-revert-files", filesPlan],
      ["history-reset-files", resetPlan],
      ["history-revert-lines", linesPlan],
    ] as const) {
      expect({ action, ok: reviewed(action, plan()) }).toEqual({ action, ok: true });
      for (const parent of [1, 2, limits.HISTORY_PARENTS_PER_COMMIT]) expect({ action, parent, ok: reviewed(action, plan({ parent, outside: true })) }).toEqual({ action, parent, ok: true });
      for (const parent of [0, -1, 1.5, limits.HISTORY_PARENTS_PER_COMMIT + 1]) expect({ action, parent, ok: reviewed(action, plan({ parent })) }).toEqual({ action, parent, ok: false });
      for (const field of ["commit", "base"]) expect({ action, field, ok: reviewed(action, plan({ [field]: "abc" })) }).toEqual({ action, field, ok: false });
      expect(reviewed(action, plan({ outside: "no" }))).toBe(false);
      for (const field of ["commit", "base", "parent", "outside"]) {
        const { [field]: _, ...rest } = plan();
        expect({ action, field, ok: reviewed(action, rest) }).toEqual({ action, field, ok: false });
      }
    }
  });

  test("a revert-files plan gives the count, the first 20 paths, and the added, deleted, renamed, and unchanged counts", () => {
    expect(reviewed("history-revert-files", filesPlan({ count: 25, paths: paths(20) }))).toBe(true);
    expect(reviewed("history-revert-files", filesPlan({ count: 1, paths: paths(1), added: 0, deleted: 0, renamed: 0, unchanged: 0 }))).toBe(true);
    expect(reviewed("history-revert-files", filesPlan({ count: 25, paths: paths(21) }))).toBe(false);
    expect(reviewed("history-revert-files", filesPlan({ paths: paths(3) }))).toBe(false);
    expect(reviewed("history-revert-files", filesPlan({ count: 0, paths: [], added: 0, deleted: 0, renamed: 0, unchanged: 0 }))).toBe(false);
    expect(reviewed("history-revert-files", filesPlan({ count: limits.MULTI_FILE_ACTION_FILES + 1, paths: paths(20) }))).toBe(false);
    // Each file has one status, and a set with no change refuses nothing-to-revert.
    expect(reviewed("history-revert-files", filesPlan({ added: 2, deleted: 2 }))).toBe(false);
    expect(reviewed("history-revert-files", filesPlan({ unchanged: 4 }))).toBe(false);
    expect(reviewed("history-revert-files", filesPlan({ local: { count: 0, paths: [] } }))).toBe(false);
  });

  test("a reset plan gives the count, the first 20 paths, the added and renamed counts, and the local and later lists", () => {
    expect(reviewed("history-reset-files", resetPlan({ local: { count: 30, paths: paths(20) }, later: { count: 2, paths: paths(2) } }))).toBe(true);
    for (const list of ["local", "later"]) {
      expect({ list, ok: reviewed("history-reset-files", resetPlan({ [list]: { count: 30, paths: paths(21) } })) }).toEqual({ list, ok: false });
      expect({ list, ok: reviewed("history-reset-files", resetPlan({ [list]: { count: 3, paths: paths(2) } })) }).toEqual({ list, ok: false });
      expect({ list, ok: reviewed("history-reset-files", resetPlan({ [list]: { count: 1, paths: [""] } })) }).toEqual({ list, ok: false });
      expect({ list, ok: reviewed("history-reset-files", resetPlan({ [list]: { count: 1, paths: paths(1), more: 0 } })) }).toEqual({ list, ok: false });
    }
    expect(reviewed("history-reset-files", resetPlan({ count: 25, paths: paths(19) }))).toBe(false);
    expect(reviewed("history-reset-files", resetPlan({ added: 2, renamed: 2 }))).toBe(false);
    expect(reviewed("history-reset-files", resetPlan({ deleted: 0 }))).toBe(false);
  });

  test("a lines plan names the path and the selected line count, or null for a whole hunk", () => {
    expect(reviewed("history-revert-lines", linesPlan({ lines: null }))).toBe(true);
    expect(reviewed("history-revert-lines", linesPlan({ lines: limits.CANONICAL_DIFF_LINES }))).toBe(true);
    expect(reviewed("history-revert-lines", linesPlan({ lines: 0 }))).toBe(false);
    expect(reviewed("history-revert-lines", linesPlan({ lines: limits.CANONICAL_DIFF_LINES + 1 }))).toBe(false);
    expect(reviewed("history-revert-lines", linesPlan({ fileBytes: "" }))).toBe(false);
    expect(reviewed("history-revert-lines", linesPlan({ scope: "staged" }))).toBe(false);
  });

  test("each plan belongs to its own action", () => {
    expect(reviewed("history-revert-files", resetPlan())).toBe(false);
    expect(reviewed("history-reset-files", filesPlan())).toBe(false);
    expect(reviewed("history-revert-lines", filesPlan())).toBe(false);
    expect(reviewed("revert-lines", linesPlan())).toBe(false);
    expect(reviewed("history-revert-files", { count: 2, paths: paths(2), newFiles: 1, staged: 2, unstaged: 0 })).toBe(false);
  });
});

describe("contract Δ9 reasons (data-model §8)", () => {
  const R = envelope.ReviewWorkbenchResult;
  const FILE_REASONS = ["overlap", "cannot-merge", "not-tracked", "merge-attribute"];
  const ACTION_REASONS = ["shallow", "merge-renormalize"];
  const file = (reason: string, name = "a.txt") => ({ path: b64(name), reason });

  test("REVERT_FILE_REASONS gains the file reasons, and WORKBENCH_UNAVAILABLE_REASONS gains all six", () => {
    expect(E.REVERT_FILE_REASONS).toEqual(expect.arrayContaining(FILE_REASONS));
    for (const reason of ACTION_REASONS) expect(E.REVERT_FILE_REASONS).not.toContain(reason);
    expect(E.WORKBENCH_UNAVAILABLE_REASONS).toEqual(expect.arrayContaining([...FILE_REASONS, ...ACTION_REASONS]));
  });

  test("a review refusal names each new reason, and only a file reason lists files", () => {
    for (const reason of [...FILE_REASONS, ...ACTION_REASONS]) expect({ reason, ok: ok(R, { reason }) }).toEqual({ reason, ok: true });
    for (const reason of FILE_REASONS) expect({ reason, ok: ok(R, { reason, files: [file(reason)], more: 0 }) }).toEqual({ reason, ok: true });
    for (const reason of ACTION_REASONS) expect({ reason, ok: ok(R, { reason, files: [file(reason)], more: 0 }) }).toEqual({ reason, ok: false });
    const twenty = Array.from({ length: 20 }, (_, i) => file(i === 0 ? "overlap" : "cannot-merge", `f${i}`));
    expect(ok(R, { reason: "overlap", files: twenty, more: 7 })).toBe(true);
    expect(ok(R, { reason: "overlap", files: [...twenty, file("not-tracked", "f20")], more: 6 })).toBe(false);
  });

  test("the reused reasons stay available", () => {
    for (const reason of ["nested-repository", "nothing-to-revert", "limit", "unstaged-changes", "ident", "in-the-way", "untracked", "size", "mode", "type", "symlink", "submodule", "index-flag", "line-endings", "encoding", "rename"]) {
      expect({ reason, ok: ok(R, { reason }) }).toEqual({ reason, ok: true });
    }
  });
});

describe("contract Δ3 run result (data-model §9)", () => {
  const R = envelope.RunWorkbenchResult;
  const COUNTS = { reverted: 0, "unstaged-only": 0, "not-changed": 0, "changed-outside": 0, "not-started": 0 };
  type Outcome = keyof typeof COUNTS;
  const countsOf = (files: { outcome: string }[]) => files.reduce((c, f) => ({ ...c, [f.outcome]: c[f.outcome as Outcome] + 1 }), { ...COUNTS, reverted: files.length === 0 ? 1 : 0 });
  const run = (fields: Record<string, unknown> = {}) => ({ action: "history-revert-files", counts: countsOf((fields.files ?? []) as { outcome: string }[]), files: [], foldersCreated: [], index: "published", ...fields });

  test("a 012 run lists files by fileId", () => {
    for (const action of ACTIONS) {
      expect({ action, ok: ok(R, run({ action })) }).toEqual({ action, ok: true });
      expect({ action, ok: ok(R, run({ action, files: [{ fileId: 3, outcome: "changed-outside" }] })) }).toEqual({ action, ok: true });
    }
    const files = [
      { fileId: 0, outcome: "not-changed", code: "refused", reason: "read-only" },
      { fileId: 5, outcome: "unstaged-only", code: "error", reason: "disk-full" },
      { fileId: limits.STATUS_LISTING_RECORDS - 1, outcome: "not-started" },
    ];
    expect(ok(R, run({ files, foldersCreated: [b64("new")] }))).toBe(true);
    expect(ok(R, run({ action: "history-reset-files", files, index: "none", reason: "revert-changed" }))).toBe(true);
  });

  test("a 012 run refuses entryId items, and an 008 run refuses fileId items", () => {
    for (const action of ACTIONS) expect({ action, ok: ok(R, run({ action, files: [{ entryId: id(), outcome: "not-started" }] })) }).toEqual({ action, ok: false });
    for (const action of ["revert-files", "revert-lines", "revert-unstaged"]) {
      expect({ action, ok: ok(R, run({ action, files: [{ fileId: 0, outcome: "not-started" }] })) }).toEqual({ action, ok: false });
      expect({ action, ok: ok(R, run({ action, files: [{ entryId: id(), outcome: "not-started" }] })) }).toEqual({ action, ok: true });
    }
    expect(ok(R, run({ files: [{ fileId: 0, entryId: id(), outcome: "not-started" }] }))).toBe(false);
    for (const fileId of [-1, 1.5, limits.STATUS_LISTING_RECORDS, "0"]) expect({ fileId, ok: ok(R, run({ files: [{ fileId, outcome: "not-started" }] })) }).toEqual({ fileId, ok: false });
  });

  test("the 008 outcome rules hold for fileId items", () => {
    expect(ok(R, run({ files: [{ fileId: 0, outcome: "not-changed", code: "refused" }] }))).toBe(false);
    expect(ok(R, run({ files: [{ fileId: 0, outcome: "changed-outside", code: "stale" }] }))).toBe(false);
    expect(ok(R, run({ files: [{ fileId: 0, outcome: "reverted" }], counts: { ...COUNTS, reverted: 2 } }))).toBe(false);
    const most = { ...COUNTS, reverted: 9975, "not-changed": 25 };
    const listed = (n: number) => Array.from({ length: n }, (_, i) => ({ fileId: i, outcome: "not-changed" }));
    expect(ok(R, run({ counts: most, files: listed(20) }))).toBe(true);
    expect(ok(R, run({ counts: most, files: listed(21) }))).toBe(false);
    expect(ok(R, run({ counts: { ...COUNTS, reverted: limits.MULTI_FILE_ACTION_FILES + 1 } }))).toBe(false);
  });

  test("a history line revert counts exactly one file", () => {
    expect(ok(R, run({ action: "history-revert-lines", counts: { ...COUNTS, reverted: 2 } }))).toBe(false);
    expect(ok(R, run({ action: "history-revert-lines", files: [{ fileId: 0, outcome: "not-changed" }, { fileId: 1, outcome: "not-changed" }] }))).toBe(false);
  });

  test("a stale run names revert-changed, and an unread run names the action only", () => {
    for (const action of ACTIONS) {
      expect({ action, ok: ok(R, { action, reason: "revert-changed" }) }).toEqual({ action, ok: true });
      expect({ action, ok: ok(R, { action, reason: "files-changed" }) }).toEqual({ action, ok: false });
      expect({ action, ok: ok(R, { action }) }).toEqual({ action, ok: true });
    }
  });
});

describe("contract Δ3 readCommitFile patchId", () => {
  const R = envelope.ReadCommitFileResult;
  const commitFile = (fields: Record<string, unknown> = {}) => ({ changesId: id(), fileId: 1, patchId: id(), facts: {}, binary: false, patch: b64("diff --git a/x b/x\n"), completeness: { state: "complete" }, ...fields });

  test("each file read carries a patchId, also a limited patch and a file without a patch", () => {
    expect(ok(R, commitFile())).toBe(true);
    expect(ok(R, commitFile({ completeness: { state: "limited", code: "OUTPUT_LIMIT", reason: "CANONICAL_DIFF_BYTES" } }))).toBe(true);
    expect(ok(R, commitFile({ binary: true, patch: null }))).toBe(true);
    const { patchId: _, ...without } = commitFile();
    expect(ok(R, without)).toBe(false);
    expect(ok(R, commitFile({ patchId: "x" }))).toBe(false);
    expect(ok(R, commitFile({ patchId: null }))).toBe(false);
  });

  test("the refusal and the missing object carry no patchId", () => {
    expect(ok(R, { reason: "path" })).toBe(true);
    expect(ok(R, { reason: "path", patchId: id() })).toBe(false);
    expect(ok(R, { remedy: { text: "Fetch." }, patchId: id() })).toBe(false);
  });
});
