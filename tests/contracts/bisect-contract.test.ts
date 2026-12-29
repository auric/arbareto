// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T020: the feature 024 contract changes (contract Δ1 to Δ5; data-model §1 to §4).
// Control: accept a short object ID in the `bisect-mark` payload; the short-ID case must fail.

import { describe, expect, test } from "bun:test";
import type { z } from "zod";
import { printOrigin } from "../origin";
import * as channel from "../../src/contracts/channel";
import * as envelope from "../../src/contracts/envelope";
import * as errors from "../../src/contracts/errors";
import * as operations from "../../src/contracts/operations";

printOrigin("../../src/contracts/envelope.ts", import.meta.dir);
printOrigin("../../src/contracts/errors.ts", import.meta.dir);

const OID = "a".repeat(40);
const OID2 = "b".repeat(40);
const id = () => crypto.randomUUID();
const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;
const request = (operation: string, payload: unknown) => ({ version: 1, sessionId: id(), requestId: id(), operation, repositoryId: id(), repositoryGeneration: 3, payload });
const check = (operation: string, payload: unknown) => {
  const result = envelope.validateRequest(request(operation, payload), "renderer");
  return result.ok ? "ok" : result.code;
};
const ACTIONS = ["bisect-start", "bisect-mark", "bisect-next", "bisect-stop"];
const state = (over: Partial<envelope.BisectState>): envelope.BisectState => ({ state: "testing", bad: OID, good: [OID2], skip: [], head: OID2, rangeCount: 5, ancestorsOk: true, mergeBase: null, firstBad: null, subject: null, possible: null, headMarked: false, ...over });

describe("contract Δ1 and Δ3: operations and review payloads", () => {
  test("readBisect is one read operation; the four actions are workbench actions with a started frame", () => {
    expect<readonly string[]>(operations.OPERATION_NAMES).toContain("readBisect");
    for (const action of ACTIONS) expect<readonly string[]>(operations.OPERATION_NAMES).not.toContain(action);
    expect<readonly string[]>(channel.WORKBENCH_ACTIONS).toEqual(expect.arrayContaining(ACTIONS));
    expect<readonly string[]>(channel.WORKBENCH_STARTED_ACTIONS).toEqual(expect.arrayContaining(ACTIONS));
    expect<readonly string[]>(operations.PHASES).toContain("bisect");
    expect(check("readBisect", {})).toBe("ok");
    expect(check("readBisect", { extra: 1 })).toBe("INVALID_REQUEST");
  });

  test("each review payload takes full object IDs and the listed marks only", () => {
    const cases: [unknown, string][] = [
      [{ action: "bisect-start", commit: OID, mark: "bad" }, "ok"],
      [{ action: "bisect-start", commit: OID, mark: "good" }, "ok"],
      [{ action: "bisect-start", commit: OID, mark: "skip" }, "INVALID_REQUEST"],
      [{ action: "bisect-mark", commit: OID, mark: "skip" }, "ok"],
      [{ action: "bisect-mark", commit: OID.slice(0, 12), mark: "bad" }, "INVALID_REQUEST"],
      [{ action: "bisect-mark", commit: "HEAD", mark: "bad" }, "INVALID_REQUEST"],
      [{ action: "bisect-mark", commit: OID, mark: "new" }, "INVALID_REQUEST"],
      // Tasks.md T095: the bar sends its HEAD as a full object ID.
      [{ action: "bisect-mark", commit: OID, mark: "bad", expectHead: OID }, "ok"],
      [{ action: "bisect-mark", commit: OID, mark: "bad", expectHead: OID.slice(0, 12) }, "INVALID_REQUEST"],
      [{ action: "bisect-next" }, "ok"],
      [{ action: "bisect-next", commit: OID }, "INVALID_REQUEST"],
      [{ action: "bisect-stop", stay: true }, "ok"],
      [{ action: "bisect-stop", stay: true, expect: { head: OID, bad: null } }, "ok"],
      [{ action: "bisect-stop", stay: true, expect: { head: OID } }, "INVALID_REQUEST"],
      [{ action: "bisect-stop" }, "INVALID_REQUEST"],
      [{ action: "bisect-stop", stay: true, ref: "HEAD" }, "INVALID_REQUEST"],
    ];
    for (const [payload, code] of cases) expect({ payload, code: check("reviewWorkbench", payload) }).toEqual({ payload, code });
  });
});

describe("contract Δ2 and data-model §1 to §3: the fact and the state", () => {
  test("the workspace snapshot carries the bisect fact none, active, or unknown", () => {
    expect(envelope.BisectFact.options).toEqual(["none", "active", "unknown"]);
    expect(envelope.WorkspaceSnapshot.shape.bisect).toBe(envelope.BisectFact);
  });

  test("the state shape: result needs firstBad equal to bad at range count 1 and a subject; reason only for unsupported; possible only for only-skipped; mergeBase only while testing", () => {
    const cases: [envelope.BisectState, boolean][] = [
      [state({}), true],
      [state({ state: "result", rangeCount: 1, firstBad: OID, subject: "Fix" }), true],
      [state({ state: "result", rangeCount: 1, firstBad: OID, subject: "" }), true],
      // Decision 2026-12-11: the subject comes only with the result.
      [state({ state: "result", rangeCount: 1, firstBad: OID }), false],
      [state({ subject: "Fix" }), false],
      [state({ state: "result", rangeCount: 2, firstBad: OID, subject: "Fix" }), false],
      [state({ state: "result", rangeCount: 1, firstBad: OID2, subject: "Fix" }), false],
      [state({ firstBad: OID }), false],
      [state({ state: "unsupported", reason: "path-filter" }), true],
      [state({ state: "unsupported" }), false],
      [state({ reason: "first-parent" }), false],
      [state({ state: "only-skipped", possible: [OID2], skip: [OID2] }), true],
      [state({ possible: [OID2] }), false],
      [state({ ancestorsOk: false, mergeBase: OID2 }), true],
      [state({ mergeBase: OID2 }), false],
      [state({ state: "waiting-good", ancestorsOk: false, mergeBase: OID2 }), false],
      [state({ head: OID.slice(0, 7) }), false],
    ];
    for (const [value, valid] of cases) expect({ value, valid: ok(envelope.BisectState, value) }).toEqual({ value, valid });
    expect(ok(envelope.ReadBisectResult, { reason: "REF_LISTING_RECORDS" })).toBe(true);
    expect(ok(envelope.ReadBisectResult, { reason: "custom-terms" })).toBe(false);
  });
});

describe("contract Δ4 and Δ5: refusals and stale reasons", () => {
  test("no UNSUPPORTED_BISECT code and no scope bisect (decision H3), the readBisect reasons, the new WORKBENCH_UNAVAILABLE reasons, and STALE_REVIEW bisect-changed", () => {
    expect<readonly string[]>(Object.values(errors.ERROR_CODES_BY_CATEGORY).flat()).not.toContain("UNSUPPORTED_BISECT");
    expect(check("openHistory", { scope: "bisect" })).toBe("INVALID_REQUEST");
    expect<readonly string[]>(errors.WORKBENCH_UNAVAILABLE_REASONS).toEqual(expect.arrayContaining(["already-marked", "needs-both-marks", "not-markable", "not-testing", "bisect-active", "no-bisect", "dirty-tree"]));
    expect<readonly string[]>(errors.STALE_REVIEW_REASONS).toContain("bisect-changed");
    const reasons: [string, boolean][] = [
      ["custom-terms", true],
      ["path-filter", true],
      ["first-parent", true],
      ["no-checkout", true],
      ["reset-when-found", true],
      ["too-many-marks", true],
      ["range-unavailable", false],
    ];
    for (const [reason, valid] of reasons) expect({ reason, valid: ok(envelope.BisectState, state({ state: "unsupported", reason: reason as never })) }).toEqual({ reason, valid });
  });
});

describe("contract Δ4: history row labels", () => {
  test("a row takes the three bisect label kinds; another bisect kind refuses", () => {
    const row = (kind: string) => ({ index: 0, oid: OID, parents: [], cell: null, labels: [{ kind, name: "refs/bisect/x", invalidUtf8: false }], checkout: false });
    for (const [kind, valid] of [["bisect-bad", true], ["bisect-good", true], ["bisect-skip", true], ["bisect-new", false]] as const) {
      expect({ kind, valid: ok(envelope.HistoryViewRow, row(kind)) }).toEqual({ kind, valid });
    }
  });
});
