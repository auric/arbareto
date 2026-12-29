// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T008: the contract changes Δ1, Δ2, Δ5, and Δ6 (data-model §1 to §4 and §7).

import { describe, expect, test } from "bun:test";
import type { z } from "zod";
import * as channel from "../../src/contracts/channel";
import * as envelope from "../../src/contracts/envelope";
import * as errors from "../../src/contracts/errors";
import * as limits from "../../src/contracts/limits";
import { printOrigin } from "../origin";

for (const module of ["channel", "envelope", "errors", "limits"]) printOrigin(`../../src/contracts/${module}.ts`, import.meta.dir);

const id = () => crypto.randomUUID();
const OID = "0123456789abcdef0123456789abcdef01234567";
const TAG_OID = "89abcdef0123456789abcdef0123456789abcdef";
const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;
const request = (operation: string, payload: unknown) => ({ version: 1, sessionId: id(), requestId: id(), operation, repositoryId: id(), repositoryGeneration: 3, payload });
const check = (operation: string, payload: unknown, side: "renderer" | "service" = "renderer") => {
  const result = envelope.validateRequest(request(operation, payload), side);
  return result.ok ? "ok" : result.code;
};

const tag = { ref: "refs/tags/v1", oid: TAG_OID, type: "tag", commit: OID, subject: "release" };
const destination = { remote: "origin", ref: "refs/tags/v1", trackingRef: null, url: "https://host.invalid/r.git", setUpstream: false, upstreamRebase: false, source: "panel" };

describe("feature 017 contract", () => {
  test("Δ1 and Δ6: the actions, the reasons, and the limits", () => {
    expect<readonly string[]>(channel.SYNC_ACTIONS).toEqual(expect.arrayContaining(["push-tag", "delete-remote-tag"]));
    for (const action of ["delete-tag", "delete-merged-branches", "set-upstream", "unset-upstream"]) {
      expect<readonly string[]>(channel.WORKBENCH_ACTIONS).toContain(action);
      expect<readonly string[]>(channel.WORKBENCH_STARTED_ACTIONS).toContain(action);
    }
    expect<readonly string[]>(errors.SYNC_UNAVAILABLE_REASONS).toEqual(expect.arrayContaining(["no-remote-choice", "tag-fetch-refspec"]));
    expect<readonly string[]>(errors.PUSH_REJECTED_REASONS).toEqual(expect.arrayContaining(["remote-tag-differs", "remote-tag-absent"]));
    expect<readonly string[]>(errors.WORKBENCH_UNAVAILABLE_REASONS).toEqual(expect.arrayContaining(["merge-in-selection", "no-remote-branch", "no-upstream"]));
    expect<readonly string[]>(errors.STALE_REVIEW_REASONS).toContain("tag-changed");
    expect({ rows: limits.MERGED_BATCH_ROWS, commits: limits.PICK_COMMITS }).toEqual({ rows: 1000, commits: 100 });
  });

  test("Δ1: the tag payloads take a full tag ref and an optional remote", () => {
    for (const action of ["push-tag", "delete-remote-tag"]) {
      for (const side of ["renderer", "service"] as const) {
        expect(check("reviewSync", { action, ref: "refs/tags/v1", remote: "origin" }, side)).toBe("ok");
        expect(check("reviewSync", { action, ref: "refs/tags/v1" }, side)).toBe("ok");
      }
      for (const ref of ["refs/heads/main", "refs/tags/", "v1"]) expect({ action, ref, code: check("reviewSync", { action, ref }) }).toEqual({ action, ref, code: "INVALID_REQUEST" });
    }
    expect(check("reviewWorkbench", { action: "delete-tag", ref: "refs/tags/v1" })).toBe("ok");
    expect(check("reviewWorkbench", { action: "delete-tag", ref: "refs/heads/v1" })).toBe("INVALID_REQUEST");
  });

  test("Δ1: the merged batch takes unique checked branches up to MERGED_BATCH_ROWS, and set-upstream takes a remote-tracking ref or null", () => {
    const batch = (branches?: string[]) => check("reviewWorkbench", { action: "delete-merged-branches", target: "refs/heads/main", ...(branches === undefined ? {} : { branches }) });
    expect(batch()).toBe("ok");
    expect(batch(["refs/heads/a"])).toBe("ok");
    expect(batch([])).toBe("INVALID_REQUEST");
    expect(batch(["refs/heads/a", "refs/heads/a"])).toBe("INVALID_REQUEST");
    expect(batch(["refs/remotes/origin/a"])).toBe("INVALID_REQUEST");
    expect(batch(Array.from({ length: limits.MERGED_BATCH_ROWS + 1 }, (_, i) => `refs/heads/b${i}`))).toBe("INVALID_REQUEST");
    expect(check("reviewWorkbench", { action: "delete-merged-branches", target: "refs/tags/v1" })).toBe("INVALID_REQUEST");
    expect(check("reviewWorkbench", { action: "set-upstream", branch: "refs/heads/a", upstream: "refs/heads/b" })).toBe("INVALID_REQUEST");
    expect(check("reviewWorkbench", { action: "unset-upstream", branch: "refs/remotes/origin/a" })).toBe("INVALID_REQUEST");
  });

  test("Δ2: a tag review names its tag; without a remote it gives the remote choice and no token", () => {
    const R = envelope.ReviewSyncResult;
    expect(ok(R, { action: "push-tag", plan: { remotes: ["origin"], destination, tag }, syncReviewToken: id() })).toBe(true);
    expect(ok(R, { action: "push-tag", plan: { remotes: ["a", "b"], tag, remoteChoice: { remotes: ["a", "b"], preselected: null } } })).toBe(true);
    // The choice issues no token, names no destination, and preselects only a listed remote.
    expect(ok(R, { action: "push-tag", plan: { remotes: ["a"], tag, remoteChoice: { remotes: ["a"], preselected: "a" } }, syncReviewToken: id() })).toBe(false);
    expect(ok(R, { action: "push-tag", plan: { remotes: ["a"], destination, tag, remoteChoice: { remotes: ["a"], preselected: "a" } } })).toBe(false);
    expect(ok(R, { action: "push-tag", plan: { remotes: ["a"], tag, remoteChoice: { remotes: ["a"], preselected: "b" } } })).toBe(false);
    // Only a tag action names a tag, and a tag action always does.
    expect(ok(R, { action: "push-tag", plan: { remotes: ["origin"], destination }, syncReviewToken: id() })).toBe(false);
    expect(ok(R, { action: "fetch", plan: { remotes: ["origin"], tag }, syncReviewToken: id() })).toBe(false);
    // A tag of a tree names no commit and no subject.
    expect(ok(R, { action: "delete-remote-tag", plan: { remotes: ["origin"], destination, tag: { ...tag, type: "tree", commit: null, subject: null } }, syncReviewToken: id() })).toBe(true);
    expect(ok(R, { action: "delete-remote-tag", plan: { remotes: ["origin"], destination, tag: { ...tag, commit: null } }, syncReviewToken: id() })).toBe(false);
  });

  test("Δ5: a tag action result holds a push part, and the remote tag reasons belong to pushing actions", () => {
    const push = { status: "rejected", oldObjectId: null, newObjectId: null, reasonText: null, lease: true, upstreamWritten: false, upstreamNotSet: false, outputTail: "" };
    for (const reason of ["remote-tag-differs", "remote-tag-absent"]) {
      expect(ok(envelope.SyncResult, { action: "delete-remote-tag", push, reason })).toBe(true);
      expect(ok(envelope.SyncResult, { action: "fetch", reason })).toBe(false);
    }
    expect(ok(envelope.SyncResult, { action: "push-tag", push: { ...push, status: "created", lease: false } })).toBe(true);
  });

  test("data-model §1, §3, and §4: the workbench plans and run results", () => {
    const R = envelope.ReviewWorkbenchResult;
    const commits = [{ objectId: OID, subject: "only" }];
    expect(ok(R, { action: "delete-tag", plan: { tag, onlyHere: 1, commits }, workbenchToken: id() })).toBe(true);
    // The list holds min(onlyHere, SYNC_LEASE_COMMITS) commits.
    expect(ok(R, { action: "delete-tag", plan: { tag, onlyHere: 2, commits }, workbenchToken: id() })).toBe(false);
    const row = { ref: "refs/heads/a", oid: OID, available: true, reason: null, worktree: null, checked: true, defaultOf: null };
    const merged = (rows: unknown[], token?: string) => ({ action: "delete-merged-branches", plan: { target: "refs/heads/main", targetOid: OID, rows }, ...(token === undefined ? {} : { workbenchToken: token }) });
    expect(ok(R, merged([row]))).toBe(true);
    expect(ok(R, merged([row], id()))).toBe(true);
    expect(ok(R, merged([{ ...row, available: false, reason: "other-worktree", worktree: "C:/wt", checked: false }]))).toBe(true);
    // Contract Δ6: every MergedRow reason, and no other reason.
    for (const reason of ["other-worktree", "head-unresolved", "config-in-include", "letter-case", "invalid-name"]) {
      const held = { ...row, available: false, reason, checked: false };
      expect({ reason, ok: ok(R, merged([held])) }).toEqual({ reason, ok: true });
      expect({ reason, ok: ok(R, merged([{ ...held, available: true }])) }).toEqual({ reason, ok: false });
    }
    for (const reason of ["no-upstream", "tag-changed", ""]) expect({ reason, ok: ok(R, merged([{ ...row, available: false, reason, checked: false }])) }).toEqual({ reason, ok: false });
    // An unavailable row and a default-branch row start unchecked.
    expect(ok(R, merged([{ ...row, available: false, reason: "other-worktree", worktree: "C:/wt" }]))).toBe(false);
    expect(ok(R, merged([{ ...row, defaultOf: "origin" }]))).toBe(false);
    const upstream = { branch: "refs/heads/a", upstream: "refs/remotes/origin/a", remote: "origin", merge: "refs/heads/a", remoteMissing: false, chosen: null };
    expect(ok(R, { action: "set-upstream", plan: upstream })).toBe(true);
    expect(ok(R, { action: "set-upstream", plan: { ...upstream, chosen: "refs/remotes/origin/b" }, workbenchToken: id() })).toBe(true);
    expect(ok(R, { action: "set-upstream", plan: upstream, workbenchToken: id() })).toBe(false);
    expect(ok(R, { action: "set-upstream", plan: { ...upstream, chosen: "refs/remotes/origin/b" } })).toBe(false);
    expect(ok(R, { action: "unset-upstream", plan: upstream, workbenchToken: id() })).toBe(true);
    expect(ok(R, { action: "unset-upstream", plan: { ...upstream, remote: null, remoteMissing: true }, workbenchToken: id() })).toBe(false);

    const Run = envelope.RunWorkbenchResult;
    expect(ok(Run, { action: "delete-tag", head: { state: "branch", target: "refs/heads/main", oid: OID }, refs: [{ ref: "refs/tags/v1" }] })).toBe(true);
    expect(ok(Run, { action: "delete-merged-branches", deleted: ["refs/heads/a"], failed: { ref: "refs/heads/b", reason: "moved" }, untouched: ["refs/heads/c"] })).toBe(true);
    expect(ok(Run, { action: "delete-merged-branches", deleted: [], failed: { ref: "refs/heads/b", reason: "not-merged" }, untouched: [] })).toBe(false);
    expect(ok(Run, { action: "unset-upstream", branch: "refs/heads/a", upstream: "" })).toBe(true);
  });
});
