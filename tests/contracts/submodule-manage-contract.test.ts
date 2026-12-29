// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T008: the contract changes of submodule Add, Remove, Sync, and Initialize (contracts/operations.md Δ1 to Δ5, data-model §1 to §5).

import { describe, expect, test } from "bun:test";
import type { z } from "zod";
import { printOrigin } from "../origin";
import * as channel from "../../src/contracts/channel";
import * as envelope from "../../src/contracts/envelope";
import * as operations from "../../src/contracts/operations";
import * as submodules from "../../src/contracts/submodules";

printOrigin("../../src/contracts/channel.ts", import.meta.dir);
printOrigin("../../src/contracts/envelope.ts", import.meta.dir);
printOrigin("../../src/contracts/submodules.ts", import.meta.dir);

const OID = "a".repeat(40);
const id = () => crypto.randomUUID();
const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;
const request = (payload: unknown) => ({ version: 1, sessionId: id(), requestId: id(), operation: "reviewWorkbench", repositoryId: id(), repositoryGeneration: 3, payload });
const check = (payload: unknown) => {
  const result = envelope.validateRequest(request(payload), "renderer");
  return result.ok ? "ok" : result.code;
};
const ACTIONS = ["submodule-add", "submodule-sync", "submodule-init", "submodule-remove", "submodule-leftovers"];
const ROW = { path: "libs/core", name: "libs/core", gitlink: OID, active: true, checkedOut: true, storedRepository: "C:/r/.git/modules/libs/core", urlModules: "../core.git", urlSettings: "C:/r/core.git" };

describe("contract Δ1 action lists", () => {
  test("the five actions are workbench actions and started actions", () => {
    expect<readonly string[]>(channel.WORKBENCH_ACTIONS).toEqual(expect.arrayContaining(ACTIONS));
    expect<readonly string[]>(channel.WORKBENCH_STARTED_ACTIONS).toEqual(expect.arrayContaining(ACTIONS));
    for (const action of ACTIONS) expect<readonly string[]>(operations.OPERATION_NAMES).not.toContain(action);
  });

  test("the integrate phase takes the step counters only", () => {
    const progress = (counters: Record<string, number>) => ({ requestId: id(), operationId: id(), state: "running", phase: "integrate", counters });
    expect(ok(operations.ProgressEvent, progress({ step: 1, stepCount: 3 }))).toBe(true);
    expect(ok(operations.ProgressEvent, progress({ percent: 5 }))).toBe(false);
  });
});

describe("contract Δ2 payloads", () => {
  test("Add takes a URL of 1 to 2,048 bytes, a path, and a branch or null", () => {
    const add = (url: string, branch: string | null = null) => check({ action: "submodule-add", url, path: "libs/new", branch });
    expect(add("https://example.invalid/r.git")).toBe("ok");
    expect(add("../r.git", "main")).toBe("ok");
    expect(add("x".repeat(2_048))).toBe("ok");
    expect(add("x".repeat(2_049))).toBe("INVALID_REQUEST");
    // 2,048 UTF-8 bytes, not 2,048 UTF-16 units.
    expect(add("é".repeat(1_025))).toBe("INVALID_REQUEST");
    expect(add("")).toBe("INVALID_REQUEST");
    expect(check({ action: "submodule-add", url: "../r.git", path: "libs/new" })).toBe("INVALID_REQUEST");
  });

  test("Sync takes a path or null; Initialize and Remove take a path; leftovers take the Add review token", () => {
    expect(check({ action: "submodule-sync", path: null })).toBe("ok");
    expect(check({ action: "submodule-sync", path: "libs/core" })).toBe("ok");
    expect(check({ action: "submodule-init", path: "libs/core" })).toBe("ok");
    expect(check({ action: "submodule-remove", path: "libs/core" })).toBe("ok");
    expect(check({ action: "submodule-remove", path: null })).toBe("INVALID_REQUEST");
    expect(check({ action: "submodule-leftovers", addReviewToken: id() })).toBe("ok");
  });
});

describe("contract Δ3 refusal reasons", () => {
  test("each reason of contracts/operations.md parses, with its own field", () => {
    for (const reason of ["url-control", "url-option", "url-password", "url-user-info", "path", "branch", "gitmodules-changed", "tracked", "ignored", "name-taken", "staged", "moved", "local-changes", "no-entry", "nested", "git-directory", "gitdir-config", "update-mode", "limit", "inactive", "active", "folder-exists", "active-value", "remote-config", "inside-submodule", "folder-not-empty", "programs", "path-link"]) {
      expect({ reason, ok: ok(envelope.ReviewWorkbenchResult, { reason }) }).toEqual({ reason, ok: true });
    }
    expect(ok(envelope.ReviewWorkbenchResult, { reason: "unpushed", count: 2 })).toBe(true);
    expect(ok(envelope.ReviewWorkbenchResult, { reason: "unpushed" })).toBe(false);
    expect(ok(envelope.ReviewWorkbenchResult, { reason: "path-name", part: "con" })).toBe(true);
    expect(ok(envelope.ReviewWorkbenchResult, { reason: "kept-git-folder", folder: "C:/r/.git/modules/x" })).toBe(true);
    expect(ok(envelope.ReviewWorkbenchResult, { reason: "kept-git-folder" })).toBe(false);
    expect(ok(envelope.ReviewWorkbenchResult, { reason: "no-such-reason" })).toBe(false);
  });
});

describe("contract Δ4 and Δ5 plans and results", () => {
  test("the plans parse", () => {
    const plan = (action: string, p: object) => ok(envelope.ReviewWorkbenchResult, { action, plan: p, workbenchToken: id() });
    expect(plan("submodule-add", { path: "libs/new", relativeUrl: false, storedRepository: "C:/r/.git/modules/libs/new", recordedAbsent: ["folder", "stored-repository"] })).toBe(true);
    expect(plan("submodule-remove", { row: ROW, ignored: { count: 0, paths: [] }, programs: [], steps: [1, 2, 3], section: true })).toBe(true);
    expect(plan("submodule-remove", { row: ROW, ignored: { count: 0, paths: [] }, programs: [], steps: [3], section: true })).toBe(false);
    expect(plan("submodule-sync", { rows: [{ path: "libs/core", urlModules: "a", urlSettings: "b", remote: { name: "origin", url: "b" }, state: "change" }], programs: [] })).toBe(true);
    expect(plan("submodule-init", { row: { ...ROW, active: false }, values: { url: "C:/r/core.git", update: null } })).toBe(true);
    const folder = { kind: "folder", path: "libs/new", fileCount: 3 };
    expect(plan("submodule-leftovers", { folders: [folder, { ...folder, kind: "stored-repository" }], wsl: false })).toBe(true);
    expect(plan("submodule-leftovers", { folders: [], wsl: false })).toBe(false);
  });

  test("the run results parse", () => {
    const run = (value: object) => ok(envelope.RunWorkbenchResult, value);
    const parts = { storedRepository: true, folder: true, modulesSection: true, indexEntry: true, settingsSection: true };
    expect(run({ action: "submodule-add", added: true, parts, nested: false })).toBe(true);
    expect(run({ action: "submodule-add", added: false, parts, nested: false, exitCode: 128, outputTail: "fatal" })).toBe(true);
    expect(run({ action: "submodule-remove", steps: [{ step: 1, state: "done" }, { step: 2, state: "not-done", exitCode: 1, command: "& git rm" }, { step: 3, state: "unknown" }], stale: true })).toBe(true);
    expect(run({ action: "submodule-sync", changes: [{ path: "libs/core", where: "remote", remote: "origin", old: "a", new: "b" }] })).toBe(true);
    expect(run({ action: "submodule-init", values: { active: "true", url: "C:/r/core.git", update: null } })).toBe(true);
    const stay = { modulesSection: false, indexEntry: true, settingsSection: false };
    expect(run({ action: "submodule-leftovers", folders: [{ kind: "folder", path: "libs/new", removed: true }], files: [{ outcome: "deleted", count: 2 }], parts: stay })).toBe(true);
    expect(run({ action: "submodule-leftovers", folders: [{ kind: "folder", path: "libs/new", removed: true }], parts: stay })).toBe(false);
    expect(run({ action: "submodule-leftovers", folders: [{ kind: "folder", path: "libs/new", removed: true }], files: [] })).toBe(false);
  });

  test("contract Δ6: `fileDelete` takes one tree with a root, a path, and an identity", () => {
    const identity = { volumeSerial: "0000000000000001", fileId: "00000000000000000000000000000002" };
    const frame = (tree: object) => ok(channel.ProcessRequest, { type: "fileDelete", callId: id(), operationId: id(), repositoryId: id(), mode: "recycle", entries: [], folders: ["C:\\r\\lib"], tree });
    expect(frame({ root: "worktree", path: "C:\\r\\lib", identity })).toBe(true);
    expect(frame({ root: "commonDirectory", path: "C:\\r\\lib", identity })).toBe(false);
    expect(frame({ root: "worktree", path: "C:\\r\\lib" })).toBe(false);
  });

  test("data-model §1 row facts take a null stored repository", () => {
    expect(ok(submodules.SubmoduleRowFacts, { ...ROW, storedRepository: null })).toBe(true);
    expect(ok(submodules.SubmoduleRowFacts, { ...ROW, storedRepository: "" })).toBe(false);
  });
});
