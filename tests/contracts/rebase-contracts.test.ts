// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T006: the feature 023 contract changes (contract Δ2, Δ3, Δ5, Δ9; data-model §2, §3, §6 to §8; plan.md D1).

import { describe, expect, test } from "bun:test";
import type { z } from "zod";
import { printOrigin } from "../origin";
import * as channel from "../../src/contracts/channel";
import * as envelope from "../../src/contracts/envelope";
import * as errors from "../../src/contracts/errors";
import { EXPORTED } from "../../src/contracts/export-schemas";
import * as limits from "../../src/contracts/limits";
import * as operations from "../../src/contracts/operations";
import workspaceSchema from "../../src/contracts/schemas/read-workspace-result.schema.json";

printOrigin("../../src/contracts/envelope.ts", import.meta.dir);
printOrigin("../../src/contracts/errors.ts", import.meta.dir);

const SCHEMAS = EXPORTED as unknown as Record<string, z.ZodType | undefined>;
const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const DIGEST = "d".repeat(64);
const id = () => crypto.randomUUID();
const ok = (schema: z.ZodType | undefined, value: unknown) => schema?.safeParse(value).success ?? false;
const request = (operation: string, payload: unknown) => ({ version: 1, sessionId: id(), requestId: id(), operation, repositoryId: id(), repositoryGeneration: 3, payload });
const review = (payload: Record<string, unknown>) => request("reviewWorkbench", { action: "interactive-rebase", base: A, digest: DIGEST, rows: [{ oid: B, action: "pick" }], messages: [], rebaseMerges: false, confirmPublished: false, ...payload });
const commit = (oid: string) => ({ oid, parents: [A], title: "t", author: { name: "n", email: "e" }, message: "t\n", messageCut: false, invalidUtf8: false });
const range = (fields: Record<string, unknown> = {}) => ({
  head: { branch: "refs/heads/main", oid: C },
  base: A,
  commits: [commit(B), commit(C)],
  merges: 0,
  published: { count: 1, ids: [B] },
  forceNote: { tracking: "refs/remotes/origin/main" },
  otherBranches: ["refs/heads/topic"],
  clean: true,
  autoSquash: { value: true, scope: "global", file: "file:.gitconfig" },
  autosquashOrder: [
    { oid: B, action: "pick" },
    { oid: C, action: "fixup" },
  ],
  digest: DIGEST,
  ...fields,
});
const facts = { kind: "edit", stopped: { oid: B, title: "t" }, step: { n: 1, m: 2 }, own: true, planPresent: true };
const run = (fields: Record<string, unknown>) => ({ action: "interactive-rebase", ...fields });

describe("feature 023 names and bounds", () => {
  test("the operation, action, started action, and phase exist", () => {
    expect(operations.OPERATION_NAMES).toContain("readRebaseRange");
    expect(channel.WORKBENCH_ACTIONS).toContain("interactive-rebase");
    expect(channel.WORKBENCH_STARTED_ACTIONS).toContain("interactive-rebase");
    expect(operations.PHASES).toContain("interactive-rebase");
    expect(operations.Phase.safeParse("interactive-rebase").success).toBe(true);
  });

  test("the data-model §6 reasons, `range-changed`, and the sync reasons exist", () => {
    for (const reason of ["at-head", "not-ancestor", "range-limit", "rows-mismatch", "fold-first", "message-keys", "message-empty", "message-cut", "merges-present", "merges-rules", "published-unconfirmed", "nothing-to-change", "dirty-tree", "invalid-config", "unknown-operation"])
      expect(errors.WORKBENCH_UNAVAILABLE_REASONS as readonly string[]).toContain(reason);
    expect(errors.STALE_REVIEW_REASONS as readonly string[]).toContain("range-changed");
    expect(errors.SYNC_UNAVAILABLE_REASONS as readonly string[]).toContain("rebase-plan-missing");
    expect(errors.SYNC_UNAVAILABLE_REASONS as readonly string[]).toContain("unstaged-changes");
  });

  test("the contract Δ5 bounds", () => {
    expect(limits.INTERACTIVE_REBASE_COMMITS).toBe(1_000);
    expect(limits.REBASE_RANGE_BYTES).toBe(4 * 1024 * 1024);
    expect(limits.REBASE_PLAN_BYTES).toBe(8 * 1024 * 1024);
    expect(limits.REBASE_STATE_LINE_BYTES).toBe(1024);
  });
});

describe("readRebaseRange", () => {
  test("the request takes one base ID", () => {
    expect(ok(SCHEMAS["renderer-envelope"], request("readRebaseRange", { base: A }))).toBe(true);
    expect(ok(SCHEMAS["service-envelope"], request("readRebaseRange", { base: A }))).toBe(true);
    expect(ok(SCHEMAS["renderer-envelope"], request("readRebaseRange", { base: "HEAD~2" }))).toBe(false);
    expect(ok(SCHEMAS["renderer-envelope"], request("readRebaseRange", { base: A, extra: 1 }))).toBe(false);
  });

  test("the result holds the data-model §2 fields", () => {
    const schema = SCHEMAS["read-rebase-range-result"];
    expect(ok(schema, range())).toBe(true);
    expect(ok(schema, range({ forceNote: null, autoSquash: null }))).toBe(true);
    expect(ok(schema, range({ autosquashOrder: null }))).toBe(true);
    expect(ok(schema, range({ digest: "x" }))).toBe(false);
    expect(ok(schema, range({ published: { count: 2, ids: [B] } }))).toBe(false);
    expect(ok(schema, range({ autosquashOrder: [{ oid: B, action: "pick" }] }))).toBe(false);
    expect(ok(schema, range({ commits: [] }))).toBe(false);
    expect(ok(schema, range({ head: { branch: "main", oid: C } }))).toBe(false);
    expect(ok(schema, range({ autosquashOrder: [{ oid: B, action: "fixup -C" }, { oid: C, action: "pick" }] }))).toBe(false);
  });

  test("the refusal holds one range reason", () => {
    const schema = SCHEMAS["read-rebase-range-result"];
    for (const reason of envelope.RANGE_REFUSALS) expect(ok(schema, { reason })).toBe(true);
    expect(ok(schema, { reason: "rows-mismatch" })).toBe(false);
  });
});

describe("reviewWorkbench interactive-rebase", () => {
  const schema = () => SCHEMAS["renderer-envelope"];

  test("the payload takes the seven actions", () => {
    for (const action of ["pick", "reword", "edit", "squash", "fixup", "fixup-c", "drop"]) expect(ok(schema(), review({ rows: [{ oid: B, action }] }))).toBe(true);
    expect(ok(schema(), review({ rows: [{ oid: B, action: "exec" }] }))).toBe(false);
    expect(ok(schema(), review({ rows: [] }))).toBe(false);
  });

  test("row and message IDs are unique", () => {
    expect(
      ok(
        schema(),
        review({
          rows: [
            { oid: B, action: "pick" },
            { oid: B, action: "drop" },
          ],
        }),
      ),
    ).toBe(false);
    expect(
      ok(
        schema(),
        review({
          messages: [
            { oid: B, text: "a" },
            { oid: B, text: "b" },
          ],
        }),
      ),
    ).toBe(false);
  });

  test("a message is a CommitMessage without NUL, and white space reaches the review", () => {
    expect(ok(schema(), review({ messages: [{ oid: B, text: "x\r\n\\y" }] }))).toBe(true);
    expect(ok(schema(), review({ messages: [{ oid: B, text: " \n\t" }] }))).toBe(true);
    expect(ok(schema(), review({ messages: [{ oid: B, text: "a\u0000b" }] }))).toBe(false);
    expect(ok(schema(), review({ messages: [{ oid: B, text: "\ud800" }] }))).toBe(false);
    expect(ok(schema(), review({ messages: [{ oid: B, text: "é".repeat(limits.COMMIT_MESSAGE_BYTES / 2 + 1) }] }))).toBe(false);
  });

  test("the rows hold at most INTERACTIVE_REBASE_COMMITS items", () => {
    const rows = Array.from({ length: limits.INTERACTIVE_REBASE_COMMITS + 1 }, (_, i) => ({ oid: i.toString(16).padStart(40, "0"), action: "pick" }));
    expect(ok(schema(), review({ rows }))).toBe(false);
    expect(ok(schema(), review({ rows: rows.slice(1) }))).toBe(true);
  });

  test("the reviewed result holds the summary counts", () => {
    const counts = { pick: 1, reword: 0, edit: 0, squash: 0, fixup: 1, "fixup-c": 0, drop: 0 };
    const plan = { branch: "refs/heads/main", head: C, base: A, rebaseMerges: false, counts };
    expect(ok(SCHEMAS["review-workbench-result"], { action: "interactive-rebase", plan, workbenchToken: id() })).toBe(true);
    expect(ok(SCHEMAS["review-workbench-result"], { reason: "fold-first" })).toBe(true);
    expect(ok(SCHEMAS["review-workbench-result"], { action: "interactive-rebase", plan: { ...plan, counts: { pick: 1 } }, workbenchToken: id() })).toBe(false);
  });
});

describe("runWorkbench interactive-rebase", () => {
  const schema = () => SCHEMAS["run-workbench-result"];

  test("data-model §8 outcomes", () => {
    expect(ok(schema(), run({ outcome: "done", oldTip: B, newTip: C }))).toBe(true);
    expect(ok(schema(), run({ outcome: "unchanged", tip: B }))).toBe(true);
    expect(ok(schema(), run({ outcome: "stopped", rebase: facts, outputTail: "x" }))).toBe(true);
    expect(ok(schema(), run({ outcome: "not-started", outputTail: "x" }))).toBe(true);
    expect(ok(schema(), run({ outcome: "not-started" }))).toBe(true);
  });

  test("each outcome holds only its own fields", () => {
    expect(ok(schema(), run({ outcome: "done", oldTip: B }))).toBe(false);
    expect(ok(schema(), run({ outcome: "done", oldTip: B, newTip: C, tip: B }))).toBe(false);
    expect(ok(schema(), run({ outcome: "unchanged" }))).toBe(false);
    expect(ok(schema(), run({ outcome: "stopped" }))).toBe(false);
    expect(ok(schema(), run({ outcome: "not-started", rebase: facts }))).toBe(false);
    expect(ok(schema(), run({ outcome: "unchanged", tip: B, outputTail: "x" }))).toBe(false);
  });

  test("a stale review gives `range-changed` only", () => {
    expect(ok(schema(), run({ reason: "range-changed" }))).toBe(true);
    expect(ok(schema(), run({ reason: "files-changed" }))).toBe(false);
  });
});

describe("sync Continue and Skip of an own rebase (plan.md D8, T059)", () => {
  const schema = () => SCHEMAS["sync-result"];
  const sync = (action: string, fields: Record<string, unknown>) => ({ action, ...fields });

  test("Continue and Skip give the plan.md D8 outcomes", () => {
    for (const action of ["continue", "skip"]) {
      expect(ok(schema(), sync(action, { outcome: "done", oldTip: B, newTip: C }))).toBe(true);
      expect(ok(schema(), sync(action, { outcome: "unchanged", tip: B }))).toBe(true);
      expect(ok(schema(), sync(action, { outcome: "stopped", rebase: facts, outputTail: "x" }))).toBe(true);
      expect(ok(schema(), sync(action, { outcome: "stopped", rebase: facts }))).toBe(true);
      expect(ok(schema(), sync(action, { outcome: "done", oldTip: B, newTip: C, messagesMaybeMissing: [B] }))).toBe(true);
      expect(ok(schema(), sync(action, { outcome: "unchanged", tip: B, messagesMaybeMissing: [B] }))).toBe(true);
      expect(ok(schema(), sync(action, { outcome: "stopped", rebase: { ...facts, messagesMaybeMissing: [B] } }))).toBe(true);
      expect(ok(schema(), sync(action, { outcome: "stopped", rebase: facts, messagesMaybeMissing: [B] }))).toBe(false);
    }
  });

  test("each outcome holds only its own fields, and no outcome holds `integration`", () => {
    expect(ok(schema(), sync("continue", { outcome: "done", oldTip: B }))).toBe(false);
    expect(ok(schema(), sync("continue", { outcome: "unchanged" }))).toBe(false);
    expect(ok(schema(), sync("continue", { outcome: "stopped" }))).toBe(false);
    expect(ok(schema(), sync("continue", { outcome: "unchanged", tip: B, outputTail: "x" }))).toBe(false);
    expect(ok(schema(), sync("continue", { outcome: "not-started", outputTail: "x" }))).toBe(false);
    expect(ok(schema(), sync("continue", { outcome: "done", oldTip: B, newTip: C, integration: { state: "done" } }))).toBe(false);
    expect(ok(schema(), sync("continue", { tip: B }))).toBe(false);
  });

  test("other actions hold no outcome, and the 003 shape stays", () => {
    for (const action of ["abort", "pull", "push"]) expect(ok(schema(), sync(action, { outcome: "unchanged", tip: B }))).toBe(false);
    expect(ok(schema(), sync("continue", { integration: { state: "done" } }))).toBe(true);
    expect(ok(schema(), sync("abort", { integration: { state: "done" } }))).toBe(true);
  });
});

describe("readWorkspace rebase facts", () => {
  test("the data-model §7 object", () => {
    expect(envelope.RebaseFacts.safeParse(facts).success).toBe(true);
    for (const kind of ["conflict", "edit", "stopped"]) expect(envelope.RebaseFacts.safeParse({ ...facts, kind }).success).toBe(true);
    expect(envelope.RebaseFacts.safeParse({ ...facts, kind: "paused" }).success).toBe(false);
    expect(envelope.RebaseFacts.safeParse({ ...facts, stopped: null, step: null, own: false, planPresent: false }).success).toBe(true);
    expect(envelope.RebaseFacts.safeParse({ ...facts, step: { n: 3, m: 2 } }).success).toBe(false);
    expect(envelope.RebaseFacts.safeParse({ ...facts, own: false, planPresent: true }).success).toBe(false);
    expect(envelope.RebaseFacts.safeParse({ ...facts, branch: "refs/heads/main" }).success).toBe(true);
    for (const kept of [true, false]) expect(envelope.RebaseFacts.safeParse({ ...facts, kept }).success).toBe(true);
    expect(envelope.RebaseFacts.safeParse({ ...facts, kept: null }).success).toBe(false);
    expect(envelope.RebaseFacts.safeParse({ ...facts, messagesMaybeMissing: [B] }).success).toBe(true);
    for (const messagesMaybeMissing of [[], ["b"], null]) expect(envelope.RebaseFacts.safeParse({ ...facts, messagesMaybeMissing }).success).toBe(false);
    expect(envelope.RebaseFacts.safeParse({ ...facts, planPresent: false, messagesMaybeMissing: [B] }).success).toBe(false);
    for (const branch of ["main", "detached HEAD", "refs/remotes/origin/main", null]) expect(envelope.RebaseFacts.safeParse({ ...facts, branch }).success).toBe(false);
  });

  test("the generated snapshot schema holds the optional `rebase` object", () => {
    const text = JSON.stringify(workspaceSchema);
    expect(text).toContain('"RebaseFacts"');
    expect(text).toContain('"rebase"');
  });
});
