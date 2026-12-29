// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 022 T003: the contract changes of `listRemotes`, `remote-change`, `prune-check`, and `remote-prune` (contract Δ1 to Δ3, data-model §1 to §5).
// Control mutation: restore the NUL, CR, LF rule in `RemoteUrl` in place of the Cc rule. The TAB, ESC, and C1 cases then turn red.

import { describe, expect, test } from "bun:test";
import type { z } from "zod";
import { printOrigin } from "../origin";
import * as channel from "../../src/contracts/channel";
import * as envelope from "../../src/contracts/envelope";
import * as errors from "../../src/contracts/errors";
import * as limits from "../../src/contracts/limits";
import * as operations from "../../src/contracts/operations";

printOrigin("../../src/contracts/envelope.ts", import.meta.dir);
printOrigin("../../src/contracts/errors.ts", import.meta.dir);

const id = () => crypto.randomUUID();
const TOKEN = "f".repeat(64);
const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;
const request = (operation: string, payload: unknown) => ({ version: 1, sessionId: id(), requestId: id(), operation, repositoryId: id(), repositoryGeneration: 3, payload });
const check = (operation: string, payload: unknown) => {
  const result = envelope.validateRequest(request(operation, payload), "renderer");
  return result.ok ? "ok" : result.code;
};
const change = (c: unknown, target: Record<string, unknown> = { remote: "origin", token: TOKEN }) => check("reviewWorkbench", { action: "remote-change", ...target, change: c });
const ADD = (url: string, name = "upstream") => change({ kind: "add", name, url }, {});

const row = (extra: Record<string, unknown> = {}) => ({
  name: "origin",
  fetchUrls: [{ text: "https://<redacted>@example.invalid/r.git", hasUserInfo: true, helper: null, scope: "local" }],
  pushUrls: [],
  trackingCount: 2,
  tracking: { prefix: "refs/remotes/origin/" },
  pushDefault: [{ scope: "local", effective: true }],
  editable: true,
  renameBlocked: null,
  token: TOKEN,
  ...extra,
});
const view = (extra: Record<string, unknown> = {}) => ({ rows: [row()], overBound: null, rewriteRules: 0, pushDefaultMultiple: [], legacyNames: [], ...extra });

describe("contract Δ1 operation and action lists", () => {
  test("listRemotes is a read operation; the changes are workbench actions, and the check is a sync action", () => {
    expect<readonly string[]>(operations.OPERATION_NAMES).toContain("listRemotes");
    expect(operations.MUTATIONS).not.toContain("listRemotes");
    expect<readonly string[]>(channel.WORKBENCH_ACTIONS).toEqual(expect.arrayContaining(["remote-change", "remote-prune"]));
    expect<readonly string[]>(channel.WORKBENCH_STARTED_ACTIONS).toEqual(expect.arrayContaining(["remote-change", "remote-prune"]));
    expect<readonly string[]>(channel.SYNC_ACTIONS).toContain("prune-check");
  });

  test("listRemotes takes the snapshot target and an empty payload", () => {
    expect(check("listRemotes", {})).toBe("ok");
    expect(check("listRemotes", { remote: "origin" })).not.toBe("ok");
  });

  test("only listRemotes and reviewSubmodules take the envelope field background, and only as true", () => {
    const send = (operation: string, payload: unknown, background: unknown) => {
      const result = envelope.validateRequest({ ...request(operation, payload), background }, "renderer");
      return result.ok ? result.request : result.code;
    };
    expect(send("listRemotes", {}, true)).toMatchObject({ background: true });
    expect(send("reviewSubmodules", { snapshotId: id() }, true)).toMatchObject({ background: true });
    expect(send("listRemotes", {}, false)).toBe("INVALID_REQUEST");
    expect(send("readRefs", {}, true)).toBe("INVALID_REQUEST");
  });
});

describe("plan.md D6 bounds", () => {
  test("the limits hold the documented values", () => {
    expect([limits.MAX_REMOTES, limits.PRUNE_CANDIDATES, limits.REMOTE_URL_BYTES, limits.REMOTE_NAME_BYTES]).toEqual([256, 5_000, 8_192, 255]);
  });
});

describe("contract Δ3 RemoteUrl and RemoteName", () => {
  test("RemoteUrl refuses NUL, CR, LF, TAB, ESC, C1 controls, an empty URL, and more than 8,192 UTF-8 bytes", () => {
    expect(ADD("https://example.invalid/r.git")).toBe("ok");
    for (const bad of ["", "https://example.invalid/\nr", "https://example.invalid/\rr", "https://example.invalid/\u0000r", "https://example.invalid/\tr", "https://example.invalid/\u001br", "https://example.invalid/\u0085r", "https://example.invalid/\u007fr"]) expect({ bad, code: ADD(bad) }).toEqual({ bad, code: "INVALID_REQUEST" });
    expect(ok(envelope.RemoteUrl, `https://example.invalid/${"a".repeat(limits.REMOTE_URL_BYTES - 24)}`)).toBe(true);
    expect(ok(envelope.RemoteUrl, `https://example.invalid/${"a".repeat(limits.REMOTE_URL_BYTES - 23)}`)).toBe(false);
    expect(ok(envelope.RemoteUrl, `https://example.invalid/${"é".repeat(limits.REMOTE_URL_BYTES / 2)}`)).toBe(false);
  });

  test("a remote name takes 1 to 255 UTF-8 bytes and no NUL; Git's own check runs in the service", () => {
    expect(ADD("u", "-dash.and/slash")).toBe("ok");
    expect(ADD("u", "")).toBe("INVALID_REQUEST");
    expect(ADD("u", "a\u0000b")).toBe("INVALID_REQUEST");
    expect(ADD("u", "n".repeat(255))).toBe("ok");
    expect(ADD("u", "n".repeat(256))).toBe("INVALID_REQUEST");
  });
});

describe("contract Δ3 remote-change kinds", () => {
  test("each kind decodes with its fields", () => {
    expect(change({ kind: "set-url", url: "u" })).toBe("ok");
    expect(change({ kind: "set-push-url", url: "u" })).toBe("ok");
    expect(change({ kind: "clear-push-url" })).toBe("ok");
    expect(change({ kind: "rename", name: "upstream" })).toBe("ok");
    expect(change({ kind: "remove" })).toBe("ok");
    expect(change({ kind: "push-default", value: true })).toBe("ok");
    expect([...envelope.REMOTE_CHANGE_KINDS]).toEqual(["add", "set-url", "set-push-url", "clear-push-url", "rename", "remove", "push-default"]);
  });

  test("Add carries no remote and no token; every other kind carries both", () => {
    expect(change({ kind: "add", name: "x", url: "u" })).toBe("INVALID_REQUEST");
    expect(change({ kind: "remove" }, {})).toBe("INVALID_REQUEST");
    expect(change({ kind: "remove" }, { remote: "origin" })).toBe("INVALID_REQUEST");
    expect(change({ kind: "remove" }, { remote: "origin", token: "x" })).toBe("INVALID_REQUEST");
    expect(change({ kind: "remove", extra: 1 })).toBe("INVALID_REQUEST");
    expect(change({ kind: "fetch" })).toBe("INVALID_REQUEST");
  });

  test("remote-prune takes a plan ID and a count from 1 to 5,000; prune-check takes a remote", () => {
    const prune = (count: number) => check("reviewWorkbench", { action: "remote-prune", planId: id(), count });
    expect([prune(1), prune(5_000), prune(0), prune(5_001)]).toEqual(["ok", "ok", "INVALID_REQUEST", "INVALID_REQUEST"]);
    expect(check("reviewSync", { action: "prune-check", remote: "origin" })).toBe("ok");
    expect(check("reviewSync", { action: "prune-check" })).toBe("INVALID_REQUEST");
  });
});

describe("data-model §1 and §2 RemotesView: no raw URL field", () => {
  test("a view decodes, and a row with any other field refuses", () => {
    expect(ok(envelope.ListRemotesResult, view())).toBe(true);
    expect(ok(envelope.ListRemotesResult, view({ rows: [row({ url: "https://user:secret@example.invalid/r.git" })] }))).toBe(false);
    expect(ok(envelope.ListRemotesResult, view({ rows: [row({ fetchUrls: [{ text: "x", hasUserInfo: false, helper: null, scope: "local", raw: "x" }] })] }))).toBe(false);
  });

  test("a helper URL shows no text; an over-bound view holds no rows", () => {
    expect(ok(envelope.ListRemotesResult, view({ rows: [row({ fetchUrls: [{ text: "", hasUserInfo: false, helper: "hg", scope: "local" }] })] }))).toBe(true);
    expect(ok(envelope.ListRemotesResult, view({ rows: [row({ fetchUrls: [{ text: "hg::x", hasUserInfo: false, helper: "hg", scope: "local" }] })] }))).toBe(false);
    expect(ok(envelope.ListRemotesResult, view({ rows: [], overBound: { count: 257 } }))).toBe(true);
    expect(ok(envelope.ListRemotesResult, view({ overBound: { count: 257 } }))).toBe(false);
  });

  test("the read-only reasons are the two of spec FR-004; only the outside reason carries a source (text pack 3)", () => {
    for (const source of errors.REMOTE_SOURCES) expect({ source, ok: ok(envelope.ListRemotesResult, view({ rows: [row({ editable: { reason: "remote-outside-repository-config", source } })] })) }).toEqual({ source, ok: true });
    expect(ok(envelope.ListRemotesResult, view({ rows: [row({ editable: { reason: "legacy-remote" } })] }))).toBe(true);
    for (const editable of [{ reason: "multi-value" }, { reason: "remote-outside-repository-config" }, { reason: "remote-outside-repository-config", source: "local" }, { reason: "remote-outside-repository-config", source: "command" }, { reason: "legacy-remote", source: "global" }])
      expect({ editable, ok: ok(envelope.ListRemotesResult, view({ rows: [row({ editable })] })) }).toEqual({ editable, ok: false });
  });

  test("tracking holds one prefix or one of the two refusals, never both and never absent", () => {
    for (const tracking of [{ prefix: "refs/remotes/a/b/" }, { refused: "custom-destination" }, { refused: "shared-destination" }]) expect({ tracking, ok: ok(envelope.ListRemotesResult, view({ rows: [row({ tracking })] })) }).toEqual({ tracking, ok: true });
    for (const tracking of [undefined, null, { prefix: "" }, { refused: "custom-fetch-refspec" }, { prefix: "refs/remotes/a/", refused: "shared-destination" }, { destinations: ["refs/remotes/a/*"] }]) expect({ tracking, ok: ok(envelope.ListRemotesResult, view({ rows: [row({ tracking })] })) }).toEqual({ tracking, ok: false });
  });
});

describe("data-model §5 refusal codes", () => {
  test("the workbench reasons hold every remote code, and STALE_REVIEW holds stale-remote and prune-stale", () => {
    const codes = ["remote-missing", "remote-exists", "remote-name-overlap", "remote-name-case", "remote-refs-exist", "invalid-remote-name", "invalid-url", "credentials-in-url", "multiple-values", "custom-fetch-refspec", "remote-outside-repository-config", "legacy-remote", "prune-outside-remote-tracking", "prune-too-many"];
    expect<readonly string[]>(errors.WORKBENCH_UNAVAILABLE_REASONS).toEqual(expect.arrayContaining(codes));
    expect<readonly string[]>(errors.STALE_REVIEW_REASONS).toEqual(expect.arrayContaining(["stale-remote", "prune-stale"]));
    for (const reason of codes.slice(0, 12).filter((r) => r !== "remote-outside-repository-config")) expect({ reason, ok: ok(envelope.ReviewWorkbenchResult, { reason }) }).toEqual({ reason, ok: true });
  });

  test("text pack 3: the outside refusal carries one source, and no other refusal carries one", () => {
    const reason = "remote-outside-repository-config";
    for (const source of errors.REMOTE_SOURCES) expect({ source, ok: ok(envelope.ReviewWorkbenchResult, { reason, source }) }).toEqual({ source, ok: true });
    expect(ok(envelope.ReviewWorkbenchResult, { reason })).toBe(false);
    expect(ok(envelope.ReviewWorkbenchResult, { reason, source: "unknown" })).toBe(false);
    expect(ok(envelope.ReviewWorkbenchResult, { reason: "legacy-remote", source: "global" })).toBe(false);
  });

  test("the run results take their stale reason, and a remote-change run carries the fresh view", () => {
    expect(ok(envelope.RunWorkbenchResult, { action: "remote-change", reason: "stale-remote" })).toBe(true);
    expect(ok(envelope.RunWorkbenchResult, { action: "remote-prune", reason: "prune-stale" })).toBe(true);
    expect(ok(envelope.RunWorkbenchResult, { action: "remote-prune", reason: "stale-remote" })).toBe(false);
    expect(ok(envelope.RunWorkbenchResult, { action: "remote-change", view: view() })).toBe(true);
    expect(ok(envelope.RunWorkbenchResult, { action: "remote-change", view: view(), reason: "remote-exists" })).toBe(true);
    expect(ok(envelope.RunWorkbenchResult, { action: "remote-prune", deleted: 2, view: view() })).toBe(true);
    expect(ok(envelope.RunWorkbenchResult, { action: "remote-prune", deleted: 0, view: view(), reason: "prune-stale" })).toBe(true);
    expect(ok(envelope.RunWorkbenchResult, { action: "remote-prune", deleted: 0, view: view(), reason: "remote-missing" })).toBe(false);
  });
});

describe("data-model §4 prune check result", () => {
  const sync = (prune: unknown, action = "prune-check") => ok(envelope.SyncResult, { action, prune });
  test("a ready plan names each candidate by its short name and no object ID", () => {
    expect(sync({ state: "ready", planId: id(), count: 1, candidates: [{ shortName: "origin/a" }] })).toBe(true);
    expect(sync({ state: "ready", planId: id(), count: 2, candidates: [{ shortName: "origin/a" }] })).toBe(false);
    expect(sync({ state: "ready", planId: id(), count: 1, candidates: [{ shortName: "origin/a", oldOid: "a".repeat(40) }] })).toBe(false);
    expect(sync({ state: "empty" })).toBe(true);
    expect(sync({ state: "refused", reason: "prune-too-many", count: 5_001 })).toBe(true);
    expect(sync({ state: "empty" }, "fetch")).toBe(false);
  });
});
