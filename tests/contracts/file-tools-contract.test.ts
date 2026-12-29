// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T015: the feature 013 contract changes (contract Δ1 to Δ8; data-model §1, §8, §9).

import { describe, expect, test } from "bun:test";
import type { z } from "zod";
import { printOrigin } from "../origin";
import * as channel from "../../src/contracts/channel";
import * as envelope from "../../src/contracts/envelope";
import * as errors from "../../src/contracts/errors";
import * as limits from "../../src/contracts/limits";
import * as operations from "../../src/contracts/operations";
import policyFile from "../../src/contracts/git-environment.json";
import { WORKBENCH_TRUST } from "../../src/frontend/trust/ask";

printOrigin("../../src/contracts/channel.ts", import.meta.dir);
printOrigin("../../src/contracts/envelope.ts", import.meta.dir);
printOrigin("../../src/contracts/errors.ts", import.meta.dir);
printOrigin("../../src/contracts/limits.ts", import.meta.dir);
printOrigin("../../src/contracts/git-environment.json", import.meta.dir);
printOrigin("../../src/frontend/trust/ask.ts", import.meta.dir);

const E = errors as unknown as Record<string, readonly string[] | undefined>;
const L = limits as unknown as Record<string, number | undefined>;
const V = envelope as unknown as Record<string, z.ZodType | undefined>;
const C = channel as unknown as Record<string, z.ZodType | undefined>;
const T = WORKBENCH_TRUST as Record<string, unknown>;

const KIB = 1024;
const MIB = 1024 * KIB;
const REPO = process.platform === "win32" ? "C:\\repo" : "/repo";
const SEP = process.platform === "win32" ? "\\" : "/";
const abs = (name: string) => `${REPO}${SEP}${name}`;
const id = () => crypto.randomUUID();
const b64 = (bytes: string | Uint8Array) => Buffer.from(bytes).toString("base64");
const ok = (schema: z.ZodType | undefined, value: unknown) => schema?.safeParse(value).success ?? false;
const ordinals = (n: number) => Array.from({ length: n }, (_, i) => i);
const ids = (n: number) => Array.from({ length: n }, () => id());
const request = (operation: string, payload: unknown, target: Record<string, unknown> = {}) => ({ version: 1, sessionId: id(), requestId: id(), operation, ...target, payload });
const renderer = (operation: string, payload: unknown, target?: Record<string, unknown>) => {
  const result = envelope.validateRequest(request(operation, payload, target), "renderer");
  return result.ok ? "ok" : result.code;
};
const service = (operation: string, payload: unknown, target?: Record<string, unknown>) => {
  const result = envelope.validateRequest(request(operation, payload, target), "service");
  return result.ok ? "ok" : result.code;
};
const snapshot = { repositoryId: id(), repositoryGeneration: 3 };
const review = (payload: unknown) => renderer("reviewWorkbench", payload, snapshot);
const NEW_OPERATIONS = ["openDifftool", "openFile", "saveFiles"];
const NEW_ACTIONS = ["rename-file", "stop-tracking"];

describe("contract Δ1 and Δ2 operations, markers, and trust", () => {
  test("three new public operations, none a mutation and none shell-only", () => {
    expect<readonly string[]>(operations.OPERATION_NAMES).toEqual(expect.arrayContaining(NEW_OPERATIONS));
    for (const name of NEW_OPERATIONS) {
      expect(operations.MUTATIONS).not.toContain(name as operations.OperationName);
      expect(operations.SHELL_ONLY).not.toContain(name as operations.OperationName);
    }
  });

  test("saveFiles joins NATIVE_FIRST; openDifftool and openFile do not", () => {
    const repositoryId = id();
    expect(envelope.NativeFirstEnvelope.safeParse(request("saveFiles", { repositoryId, changesId: id(), fileIds: [0] })).success).toBe(true);
    expect(envelope.NativeFirstEnvelope.safeParse(request("openFile", { repositoryId, source: { entryId: id() }, version: "working", verb: "open" })).success).toBe(false);
    expect(envelope.NativeFirstEnvelope.safeParse(request("openDifftool", { repositoryId, source: { changesId: id(), fileIds: [0] }, variant: "parent-commit" })).success).toBe(false);
  });

  test("reviewWorkbench gains rename-file and stop-tracking with new started marker actions", () => {
    expect<readonly string[]>(channel.WORKBENCH_ACTIONS).toEqual(expect.arrayContaining(NEW_ACTIONS));
    expect<readonly string[]>(channel.WORKBENCH_STARTED_ACTIONS).toEqual(expect.arrayContaining(NEW_ACTIONS));
    const started = { type: "started", callId: id(), operationId: id(), repositoryId: id(), kind: "workbench", worktreeRoot: REPO, commonDirectory: abs(".git") };
    for (const action of NEW_ACTIONS) {
      expect(ok(channel.MutationRequest, { ...started, action })).toBe(true);
      expect(ok(channel.MutationRequest, { ...started, kind: "sync", action })).toBe(false);
    }
  });

  test("rename-file and stop-tracking use no trust class (MutationKind workbench, trust null)", () => {
    for (const action of NEW_ACTIONS) {
      expect(Object.hasOwn(T, action)).toBe(true);
      expect(T[action]).toBeNull();
    }
  });

  test("TrustAction gains difftool, revision, and open; a confirm of open with no keys passes", () => {
    expect<readonly string[]>(channel.TRUST_ACTIONS).toEqual(expect.arrayContaining(["difftool", "revision", "open"]));
    const none = { names: [], more: 0 };
    const details = { hooks: none, filters: none, monitors: none, mergeDrivers: none, mergeTools: none, signing: none, other: none, connection: none };
    const confirm = { type: "confirm", worktreeRoot: REPO, adminDirectory: abs(".git"), commonDirectory: abs(".git"), gitSelectedPath: abs("git.exe"), policyVersion: 2, details };
    for (const action of ["difftool", "revision", "open"]) expect(ok(channel.TrustCall, { ...confirm, action })).toBe(true);
  });

  test("progress phase difftool carries only the counter open", () => {
    const event = (counters: Record<string, number>) => ({ requestId: id(), operationId: id(), state: "running", phase: "difftool", counters, stalled: false });
    expect<readonly string[]>(operations.PHASES).toContain("difftool");
    expect(ok(envelope.ProgressEvent, event({ open: 3 }))).toBe(true);
    expect(ok(envelope.ProgressEvent, event({}))).toBe(true);
    for (const counter of ["fileIndex", "percent"]) expect(ok(envelope.ProgressEvent, event({ [counter]: 1 }))).toBe(false);
  });
});

describe("contract Δ3 payloads (data-model §1, Δ8 invalid requests)", () => {
  const repositoryId = id();
  const changesId = id();
  const snapshotId = id();

  test("openDifftool History source: 1 to 10 unique file IDs and a variant", () => {
    const history = (fileIds: unknown, variant?: unknown) => renderer("openDifftool", { repositoryId, source: { changesId, fileIds }, ...(variant === undefined ? {} : { variant }) });
    for (const variant of ["parent-commit", "parent-working", "commit-working"]) expect(history([0], variant)).toBe("ok");
    expect(history(ordinals(10), "parent-commit")).toBe("ok");
    expect(history([], "parent-commit")).toBe("INVALID_REQUEST");
    expect(history(ordinals(11), "parent-commit")).toBe("INVALID_REQUEST");
    expect(history([2, 2], "parent-commit")).toBe("INVALID_REQUEST");
    expect(history([0])).toBe("INVALID_REQUEST");
    expect(history([0], "working")).toBe("INVALID_REQUEST");
  });

  test("openDifftool Commit-view source: 1 to 10 unique entry IDs, a list, and no variant", () => {
    const view = (entryIds: unknown, fields: Record<string, unknown> = {}) => renderer("openDifftool", { repositoryId, source: { snapshotId, entryIds, list: "unstaged" }, ...fields });
    expect(view(ids(1))).toBe("ok");
    expect(renderer("openDifftool", { repositoryId, source: { snapshotId, entryIds: ids(10), list: "staged" } })).toBe("ok");
    expect(view([])).toBe("INVALID_REQUEST");
    expect(view(ids(11))).toBe("INVALID_REQUEST");
    const same = id();
    expect(view([same, same])).toBe("INVALID_REQUEST");
    expect(view(ids(1), { variant: "parent-commit" })).toBe("INVALID_REQUEST");
    expect(renderer("openDifftool", { repositoryId, source: { snapshotId, entryIds: ids(1), list: "both" } })).toBe("INVALID_REQUEST");
    expect(renderer("openDifftool", { repositoryId, source: { snapshotId, entryIds: ids(1), list: "unstaged", path: "a.txt" } })).toBe("INVALID_REQUEST");
  });

  test("openFile: edit only with working, revision only with the History source", () => {
    const open = (source: unknown, version: string, verb: string) => renderer("openFile", { repositoryId, source, version, verb });
    const history = { changesId, fileId: 4 };
    const entry = { entryId: id() };
    for (const verb of ["open", "openWith", "edit"]) {
      expect(open(history, "working", verb)).toBe("ok");
      expect(open(entry, "working", verb)).toBe("ok");
    }
    for (const verb of ["open", "openWith"]) expect(open(history, "revision", verb)).toBe("ok");
    expect(open(history, "revision", "edit")).toBe("INVALID_REQUEST");
    expect(open(entry, "revision", "open")).toBe("INVALID_REQUEST");
    expect(open(history, "working", "print")).toBe("INVALID_REQUEST");
    expect(open({ ...history, ...entry }, "working", "open")).toBe("INVALID_REQUEST");
    expect(renderer("openFile", { repositoryId, source: history, version: "working", verb: "open", path: "C:\\x" })).toBe("INVALID_REQUEST");
  });

  test("saveFiles: 1 to 1,000 unique IDs, and no path, repository path, or identity from the renderer", () => {
    const save = (fileIds: unknown, fields: Record<string, unknown> = {}) => renderer("saveFiles", { repositoryId, changesId, fileIds, ...fields });
    expect(save([0])).toBe("ok");
    expect(save(ordinals(limits.SAVE_FILES_PER_ACTION))).toBe("ok");
    expect(save([])).toBe("INVALID_REQUEST");
    expect(save(ordinals(limits.SAVE_FILES_PER_ACTION + 1))).toBe("INVALID_REQUEST");
    expect(save([1, 1])).toBe("INVALID_REQUEST");
    for (const field of ["target", "folder", "path", "worktreeRoot", "gitDirectory", "commonDirectory", "repository", "identity"]) expect(save([0], { [field]: abs("x") })).toBe("INVALID_REQUEST");
  });

  // Main-session decision of 2026-11-29 (plan D7): `defaultName` presets the Save dialog only. The schema bounds its length.
  // The shell applies the component rule and ignores a name that fails it, so a separator passes the schema.
  test("saveFiles: an optional defaultName of 1 to 255 UTF-16 units, which the forwarded request never carries", () => {
    const save = (defaultName: unknown) => renderer("saveFiles", { repositoryId, changesId, fileIds: [0], defaultName });
    expect(save("a.txt")).toBe("ok");
    expect(save("x".repeat(limits.FILE_FACT_COMPONENT_UNITS))).toBe("ok");
    expect(save("a/b:c")).toBe("ok");
    expect(save("")).toBe("INVALID_REQUEST");
    expect(save("x".repeat(limits.FILE_FACT_COMPONENT_UNITS + 1))).toBe("INVALID_REQUEST");
    expect(save(7)).toBe("INVALID_REQUEST");
    expect(service("saveFiles", { repositoryId, changesId, fileIds: [0], target: abs("a.txt"), defaultName: "a.txt" })).toBe("INVALID_REQUEST");
  });

  test("the forwarded saveFiles takes target for one file or folder for several files", () => {
    const save = (fileIds: number[], fields: Record<string, unknown>) => service("saveFiles", { repositoryId, changesId, fileIds, ...fields });
    expect(save([0], { target: abs("a.txt") })).toBe("ok");
    expect(save([0, 1], { folder: abs("out") })).toBe("ok");
    expect(save([0], { folder: abs("out") })).toBe("INVALID_REQUEST");
    expect(save([0, 1], { target: abs("a.txt") })).toBe("INVALID_REQUEST");
    expect(save([0], {})).toBe("INVALID_REQUEST");
    expect(save([0], { target: abs("a.txt"), folder: abs("out") })).toBe("INVALID_REQUEST");
    expect(save([0], { target: "relative.txt" })).toBe("INVALID_REQUEST");
  });

  test("revealPath takes the entry form or the History source form, never both", () => {
    const reveal = (payload: Record<string, unknown>) => renderer("revealPath", { repositoryId, ...payload });
    expect(reveal({ entryId: id() })).toBe("ok");
    expect(reveal({ entryId: id(), folder: b64("src") })).toBe("ok");
    expect(reveal({ source: { changesId, fileId: 2 } })).toBe("ok");
    expect(reveal({ source: { changesId, fileId: 2 }, folder: b64("src") })).toBe("ok");
    expect(reveal({ entryId: id(), source: { changesId, fileId: 2 } })).toBe("INVALID_REQUEST");
    expect(reveal({ source: { changesId } })).toBe("INVALID_REQUEST");
    expect(service("revealPath", { repositoryId, source: { changesId, fileId: 2 } })).toBe("ok");
  });

  test("rename-file takes a strict UTF-8 target of 1 to 4,096 bytes", () => {
    const rename = (to: unknown) => review({ action: "rename-file", snapshotId, changesId, fileId: 3, to });
    expect(limits.RENAME_PATH_BYTES).toBe(4096);
    expect(rename(b64("docs/new.txt"))).toBe("ok");
    expect(rename(b64("ä".repeat(2048)))).toBe("ok");
    expect(rename(b64("a".repeat(4096)))).toBe("ok");
    expect(rename("")).toBe("INVALID_REQUEST");
    expect(rename(b64("a".repeat(4097)))).toBe("INVALID_REQUEST");
    expect(rename(b64(new Uint8Array([0x61, 0xff, 0x62])))).toBe("INVALID_REQUEST");
    expect(rename(b64(new Uint8Array([0xed, 0xa0, 0x80])))).toBe("INVALID_REQUEST");
    expect(rename("docs/new.txt")).toBe("INVALID_REQUEST");
    expect(review({ action: "rename-file", snapshotId, changesId, fileId: 3 })).toBe("INVALID_REQUEST");
  });

  test("stop-tracking takes one file ID and no other field", () => {
    expect(review({ action: "stop-tracking", snapshotId, changesId, fileId: 0 })).toBe("ok");
    expect(review({ action: "stop-tracking", snapshotId, changesId, fileIds: [0] })).toBe("INVALID_REQUEST");
    expect(review({ action: "stop-tracking", snapshotId, changesId, fileId: 0, to: b64("x") })).toBe("INVALID_REQUEST");
  });
});

describe("contract Δ5 limits", () => {
  test("the four bounds and the difftool stderr tail", () => {
    expect([L.DIFFTOOL_FILES_PER_ACTION, L.REVISION_FILE_BYTES, L.SAVE_FILES_PER_ACTION, L.SAVE_TOTAL_BYTES]).toEqual([10, 512 * MIB, 1000, 2048 * MIB]);
    expect([L.DIFFTOOL_TAIL_LINES, L.DIFFTOOL_TAIL_BYTES]).toEqual([20, 4 * KIB]);
  });
});

describe("contract Δ6 environment policy difftool", () => {
  const policies = policyFile.policies as Record<string, { remove: string[]; removePrefixes: string[]; set: Record<string, string>; indexFileVariable: unknown; preserve: string[] }>;

  test("EnvironmentPolicy holds difftool", () => {
    expect<readonly string[]>(channel.EnvironmentPolicy.options).toContain("difftool");
  });

  test("difftool is the mergetool policy plus the GIT_DIFFTOOL_ prefix and three removed variables", () => {
    const { mergetool, difftool } = policies;
    expect(difftool).toBeDefined();
    expect(difftool!.set).toEqual(mergetool!.set);
    expect(difftool!.preserve).toEqual(mergetool!.preserve);
    expect(difftool!.indexFileVariable).toBeNull();
    expect(difftool!.removePrefixes.toSorted()).toEqual([...mergetool!.removePrefixes, "GIT_DIFFTOOL_"].toSorted());
    expect(difftool!.remove.toSorted()).toEqual([...mergetool!.remove, "GIT_DIFF_TOOL", "GIT_MERGETOOL_GUI", "GIT_EXTERNAL_DIFF"].toSorted());
  });

  test("a run frame takes the difftool policy with the ceiling limits", () => {
    const run = { type: "run", callId: id(), operationId: id(), arguments: ["--no-lazy-fetch", "difftool"], environmentPolicy: "difftool", contextKind: "registeredOperation", gitInstallationId: id(), repositoryId: id(), limits: { ceilingMs: 1000 } };
    expect(ok(channel.ProcessRequest, run)).toBe(true);
  });
});

describe("contract Δ7 errors (data-model §8)", () => {
  test("FILE_TOOL_REASONS holds the 013 names, and WORKBENCH_UNAVAILABLE_REASONS holds them all", () => {
    const names = E.FILE_TOOL_REASONS ?? [];
    for (const name of ["no-difftool", "difftool-name", "unknown-difftool", "no-difference", "added", "deleted", "link", "type-changed", "dangerous", "no-edit-verb", "absent", "folder", "name", "exists", "in-repository", "index-flag", "same-path", "target-name", "target-tracked", "target-folder", "target-exists", "case-only", "staged"]) {
      expect({ name, listed: names.includes(name) }).toEqual({ name, listed: true });
    }
    expect(names).not.toContain("difftool-limit");
    expect(names).not.toContain("open-failed");
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(E.WORKBENCH_UNAVAILABLE_REASONS ?? []).toContain(name);
    expect(new Set(E.WORKBENCH_UNAVAILABLE_REASONS).size).toBe(E.WORKBENCH_UNAVAILABLE_REASONS?.length ?? -1);
  });

  test("no new error code, and UNKNOWN_TARGET holds absent and path", () => {
    expect(errors.ERROR_CODES).not.toContain("FILE_TOOL_UNAVAILABLE" as errors.ErrorCode);
    // Feature 015 contract Δ9 adds `missing-object`.
    expect([...(E.UNKNOWN_TARGET_REASONS ?? [])]).toEqual(["absent", "path", "missing-object"]);
  });
});

describe("data-model §9 results", () => {
  test("openDifftool: per-file exits, its own refusal reasons, or a bounded stderr tail", () => {
    const R = V.OpenDifftoolResult;
    expect(ok(R, { exits: [0] })).toBe(true);
    expect(ok(R, { exits: [0, 1, 128, 0, 0, 0, 0, 0, 0, 0] })).toBe(true);
    expect(ok(R, { exits: [] })).toBe(false);
    expect(ok(R, { exits: ordinals(11) })).toBe(false);
    for (const reason of ["no-difftool", "difftool-name", "unknown-difftool", "unreadable", "no-difference", "shallow", "added", "deleted", "submodule", "link", "type-changed", "untracked", "conflicted", "path", "limit"]) {
      expect({ reason, valid: ok(R, { reason }) }).toEqual({ reason, valid: true });
    }
    for (const reason of ["dangerous", "in-repository", "difftool-limit", "target-name"]) expect({ reason, valid: ok(R, { reason }) }).toEqual({ reason, valid: false });
    expect(ok(R, { outputTail: "fatal: no tool\n" })).toBe(true);
    expect(ok(R, { outputTail: "x\n".repeat(20) })).toBe(true);
    expect(ok(R, { outputTail: "x\n".repeat(21) })).toBe(false);
    expect(ok(R, { outputTail: "x".repeat(4 * KIB + 1) })).toBe(false);
    expect(ok(R, { reason: "no-difftool", outputTail: "x" })).toBe(false);
  });

  test("openFile: its own refusal reasons, an HRESULT, or a local write error", () => {
    const R = V.OpenFileResult;
    for (const reason of ["dangerous", "no-edit-verb", "absent", "folder", "path", "link", "name", "deleted", "submodule"]) expect({ reason, valid: ok(R, { reason }) }).toEqual({ reason, valid: true });
    for (const reason of ["no-difftool", "in-repository", "exists", "open-failed"]) expect({ reason, valid: ok(R, { reason }) }).toEqual({ reason, valid: false });
    expect(ok(R, { hresult: 5 })).toBe(true);
    expect(ok(R, { hresult: 0xffffffff })).toBe(true);
    expect(ok(R, { hresult: -1 })).toBe(false);
    expect(ok(R, { hresult: 5, reason: "absent" })).toBe(false);
    expect(ok(R, { error: "disk-full" })).toBe(true);
    expect(ok(R, { error: "full" })).toBe(false);
    expect(ok(R, { error: "disk-full", removed: 0 })).toBe(false);
  });

  test("saveFiles: saved, removed, its own refusals, exists with the first targets, or a write error", () => {
    const R = V.SaveFilesResult;
    expect(ok(R, { saved: 3 })).toBe(true);
    expect(ok(R, { removed: 2 })).toBe(true);
    for (const reason of ["in-repository", "unreadable", "name", "deleted", "submodule", "link", "path"]) expect({ reason, valid: ok(R, { reason }) }).toEqual({ reason, valid: true });
    for (const reason of ["dangerous", "no-difftool", "limit", "folder"]) expect({ reason, valid: ok(R, { reason }) }).toEqual({ reason, valid: false });
    expect(ok(R, { reason: "exists", paths: [b64("a.txt")], more: 0 })).toBe(true);
    expect(ok(R, { reason: "exists" })).toBe(false);
    expect(ok(R, { reason: "exists", paths: [], more: 0 })).toBe(false);
    expect(ok(R, { reason: "exists", paths: Array.from({ length: 21 }, (_, i) => b64(`f${i}`)), more: 0 })).toBe(false);
    expect(ok(R, { reason: "name", paths: [b64("a.txt")], more: 0 })).toBe(false);
    expect(ok(R, { error: "disk-full", removed: 0 })).toBe(true);
    expect(ok(R, { error: "nope", removed: 0 })).toBe(false);
  });

  test("the review plans of rename-file and stop-tracking", () => {
    const R = V.ReviewWorkbenchResult;
    expect(ok(R, { action: "rename-file", plan: { from: b64("a.txt"), to: b64("b/a.txt") }, workbenchToken: id() })).toBe(true);
    expect(ok(R, { action: "stop-tracking", plan: { path: b64("a.txt") }, workbenchToken: id() })).toBe(true);
    expect(ok(R, { action: "rename-file", plan: { path: b64("a.txt") }, workbenchToken: id() })).toBe(false);
    for (const reason of ["same-path", "target-name", "target-tracked", "target-folder", "target-exists", "case-only", "index-flag", "staged"]) {
      expect({ reason, valid: ok(R, { reason }) }).toEqual({ reason, valid: true });
    }
  });

  test("the run results of rename-file and stop-tracking", () => {
    const R = V.RunWorkbenchResult;
    const rename = (fields: Record<string, unknown>) => ok(R, { action: "rename-file", ...fields });
    for (const outcome of ["renamed", "both-names", "unchanged"]) expect(rename({ outcome })).toBe(true);
    for (const reason of ["target-exists", "identity", "case-only"]) expect(rename({ outcome: "index-only", reason })).toBe(true);
    expect(rename({ outcome: "index-only", hresult: 5 })).toBe(true);
    expect(rename({ outcome: "index-only" })).toBe(false);
    expect(rename({ outcome: "index-only", reason: "identity", hresult: 5 })).toBe(false);
    expect(rename({ outcome: "renamed", reason: "identity" })).toBe(false);
    expect(rename({ outcome: "unchanged", outputTail: "fatal: x\n" })).toBe(true);
    expect(rename({ outcome: "renamed", outputTail: "fatal: x\n" })).toBe(false);
    const stop = (fields: Record<string, unknown>) => ok(R, { action: "stop-tracking", ...fields });
    expect(stop({ outcome: "untracked" })).toBe(true);
    expect(stop({ outcome: "unchanged", outputTail: "fatal: x\n" })).toBe(true);
    expect(stop({ outcome: "untracked", outputTail: "fatal: x\n" })).toBe(false);
    expect(stop({ outcome: "renamed" })).toBe(false);
  });
});

describe("contract Δ4 private frames", () => {
  const call = { callId: id(), operationId: id() };
  const reply = (value: Record<string, unknown>) => ok(channel.ProcessReply, { callId: call.callId, ...value });

  test("shellOpen takes open, openWith, or edit, and an optional repository", () => {
    const open = (fields: Record<string, unknown>) => ok(channel.ProcessRequest, { type: "shellOpen", ...call, path: abs("a.txt"), ...fields });
    for (const verb of ["open", "openWith", "edit"]) {
      expect(open({ verb, repositoryId: id() })).toBe(true);
      expect(open({ verb })).toBe(true);
    }
    expect(open({ verb: "runas" })).toBe(false);
    expect(open({ verb: "open", path: "a.txt" })).toBe(false);
  });

  test("shellOpen replies", () => {
    for (const result of ["opened", "canceled", "absent"]) expect(reply({ type: "shellOpen", result })).toBe(true);
    for (const reason of ["link", "folder", "dangerous", "no-edit-verb", "path"]) expect(reply({ type: "shellOpen", result: "refused", reason })).toBe(true);
    expect(reply({ type: "shellOpen", result: "refused", reason: "exists" })).toBe(false);
    expect(reply({ type: "shellOpen", result: "failed", hresult: 0x80070483 })).toBe(true);
    expect(reply({ type: "shellOpen", result: "failed" })).toBe(false);
  });

  test("fileMove takes the two paths and the bound file identity; replies", () => {
    const identity = { volumeSerial: "0".repeat(16), fileId: "1".repeat(32) };
    const move = (fields: Record<string, unknown>) => ok(channel.ProcessRequest, { type: "fileMove", ...call, repositoryId: id(), from: abs("a.txt"), to: abs("b.txt"), identity, ...fields });
    expect(move({})).toBe(true);
    expect(move({ identity: undefined })).toBe(false);
    expect(move({ to: "b.txt" })).toBe(false);
    expect(move({ replace: true })).toBe(false);
    expect(reply({ type: "fileMove", result: "moved" })).toBe(true);
    for (const reason of ["target-exists", "identity", "case-only"]) expect(reply({ type: "fileMove", result: "refused", reason })).toBe(true);
    expect(reply({ type: "fileMove", result: "refused", reason: "both-names" })).toBe(false);
    expect(reply({ type: "fileMove", result: "failed", hresult: 5 })).toBe(true);
  });

  // T072 (plan D13): a WSL move sends the WSL identity with the bound size; the WSL script adds two replies.
  test("fileMove: the WSL identity comes with size and the Windows identity without it; both-names and error replies", () => {
    const wsl = { distroGuid: "{c6d24ae9-40f2-40bf-b35d-bf0b6ca4ea00}", fileSystemId: "fedc9aa3bd65bc57", inode: "4242" };
    const windows = { volumeSerial: "0".repeat(16), fileId: "1".repeat(32) };
    const move = (fields: Record<string, unknown>) => ok(channel.ProcessRequest, { type: "fileMove", ...call, repositoryId: id(), from: abs("a.txt"), to: abs("b.txt"), ...fields });
    expect(move({ identity: wsl, size: 0 })).toBe(true);
    expect(move({ identity: wsl })).toBe(false);
    expect(move({ identity: windows, size: 5 })).toBe(false);
    expect(move({ identity: wsl, size: -1 })).toBe(false);
    expect(reply({ type: "fileMove", result: "both-names" })).toBe(true);
    for (const code of ["access-denied", "io-error", "other-error"]) expect(reply({ type: "fileMove", result: "error", code })).toBe(true);
    expect(reply({ type: "fileMove", result: "error", code: "disk-full" })).toBe(false);
    expect(reply({ type: "fileMove", result: "error" })).toBe(false);
  });

  // T072 (plan D2, D13): `test -f "$(git --exec-path)/mergetools/<name>"` in the distro.
  test("wslFiles mode tool takes one Linux name and gives toolFile", () => {
    const tool = (name: unknown) => ok(channel.ProcessRequest, { type: "wslFiles", ...call, contextKind: "registeredOperation", gitInstallationId: id(), repositoryId: id(), mode: "tool", name });
    for (const name of ["vimdiff", "bc", "con", "a.", "x:y"]) expect({ name, ok: tool(name) }).toEqual({ name, ok: true });
    for (const name of ["", ".", "..", "a/b", "a\0b", "x".repeat(256), 3]) expect({ name, ok: tool(name) }).toEqual({ name, ok: false });
    expect(reply({ type: "wslFiles", results: [{ kind: "toolFile", regular: true }] })).toBe(true);
    expect(reply({ type: "wslFiles", results: [{ kind: "toolFile" }] })).toBe(false);
  });

  // T072: `index-only` carries exactly one of `reason`, `hresult`, and the WSL `error` code.
  test("the rename-file result index-only carries exactly one of reason, hresult, and error", () => {
    const result = (value: Record<string, unknown>) => ok(envelope.RunWorkbenchResult, { action: "rename-file", ...value });
    expect(result({ outcome: "index-only", error: "access-denied" })).toBe(true);
    expect(result({ outcome: "index-only", error: "access-denied", reason: "identity" })).toBe(false);
    expect(result({ outcome: "index-only", hresult: 5, error: "io-error" })).toBe(false);
    expect(result({ outcome: "both-names" })).toBe(true);
    expect(result({ outcome: "both-names", error: "io-error" })).toBe(false);
  });

  // T074 early review M1: a generic shell refusal of `fileMove` after the publication gives `index-only` with its 001 code (`REFUSED_CODES`).
  test("the rename-file result index-only carries the code of a generic shell refusal as its only carrier", () => {
    const result = (value: Record<string, unknown>) => ok(envelope.RunWorkbenchResult, { action: "rename-file", ...value });
    for (const code of channel.REFUSED_CODES) expect({ code, ok: result({ outcome: "index-only", code }) }).toEqual({ code, ok: true });
    expect(result({ outcome: "index-only", code: "GIT_FAILED" })).toBe(false);
    expect(result({ outcome: "index-only", code: "UNKNOWN_TARGET", hresult: 5 })).toBe(false);
    expect(result({ outcome: "renamed", code: "UNKNOWN_TARGET" })).toBe(false);
  });

  test("saveOpen: one target, or a folder with 2 to 1,000 items of components", () => {
    const repository = { worktreeRoot: REPO, gitDirectory: abs(".git"), commonDirectory: abs(".git") };
    const open = (fields: Record<string, unknown>) => ok(channel.ProcessRequest, { type: "saveOpen", ...call, repositoryId: id(), repository, ...fields });
    expect(open({ target: abs("out.txt") })).toBe(true);
    expect(open({ folder: abs("out"), items: [["a.txt"], ["src", "b.txt"]] })).toBe(true);
    expect(open({ folder: abs("out"), items: Array.from({ length: limits.SAVE_FILES_PER_ACTION }, (_, i) => [`f${i}`]) })).toBe(true);
    expect(open({ folder: abs("out"), items: Array.from({ length: limits.SAVE_FILES_PER_ACTION + 1 }, (_, i) => [`f${i}`]) })).toBe(false);
    expect(open({ folder: abs("out"), items: [["a.txt"]] })).toBe(false);
    expect(open({ folder: abs("out"), items: [["a.txt"], []] })).toBe(false);
    expect(open({ folder: abs("out"), items: [["a.txt"], [".."]] })).toBe(false);
    expect(open({ target: abs("out.txt"), folder: abs("out"), items: [["a"], ["b"]] })).toBe(false);
    expect(open({ target: abs("out.txt"), items: [["a"], ["b"]] })).toBe(false);
    expect(open({ target: "out.txt" })).toBe(false);
    expect(open({ target: abs("out.txt"), repository: { worktreeRoot: REPO } })).toBe(false);
  });

  test("saveOpen replies", () => {
    expect(reply({ type: "saveOpen", result: "ready" })).toBe(true);
    for (const reason of ["in-repository", "unreadable", "name"]) expect(reply({ type: "saveOpen", result: "refused", reason })).toBe(true);
    // Contract Δ4 lists no `limit` refusal and no `error` reply for `saveOpen` (T098).
    expect(reply({ type: "saveOpen", result: "refused", reason: "limit" })).toBe(false);
    expect(reply({ type: "saveOpen", result: "refused", reason: "exists", paths: [b64("a.txt")], more: 3 })).toBe(true);
    expect(reply({ type: "saveOpen", result: "refused", reason: "exists" })).toBe(false);
    expect(reply({ type: "saveOpen", result: "refused", reason: "in-repository", paths: [b64("a.txt")], more: 0 })).toBe(false);
    expect(reply({ type: "saveOpen", result: "error", code: "disk-full" })).toBe(false);
  });

  test("saveWrite: the schema leaves the frame byte bound to the shell; only an end frame is empty", () => {
    const write = (fields: Record<string, unknown>) => ok(channel.ProcessRequest, { type: "saveWrite", ...call, item: 0, end: false, ...fields });
    expect(write({ data: b64("abc") })).toBe(true);
    expect(write({ data: b64(new Uint8Array(limits.INLINE_PROCESS_INPUT_BYTES + 1)) })).toBe(true);
    expect(write({ data: "", end: true })).toBe(true);
    expect(write({ data: "" })).toBe(false);
    expect(write({ data: b64("abc"), item: limits.SAVE_FILES_PER_ACTION })).toBe(false);
    expect(write({ data: "!!" })).toBe(false);
    expect(reply({ type: "saveWrite", result: "written" })).toBe(true);
    expect(reply({ type: "saveWrite", result: "refused", reason: "limit" })).toBe(true);
    expect(reply({ type: "saveWrite", result: "refused", reason: "exists" })).toBe(false);
    expect(reply({ type: "saveWrite", result: "error", code: "access-denied" })).toBe(true);
    // T089 (proposed): the plan.md D7 check of a folder that the write opens.
    for (const reason of ["in-repository", "unreadable"]) expect({ reason, ok: reply({ type: "saveWrite", result: "refused", reason }) }).toEqual({ reason, ok: true });
  });

  test("saveClose: done or cancel; replies count the saved or removed entries", () => {
    for (const end of ["done", "cancel"]) expect(ok(channel.ProcessRequest, { type: "saveClose", ...call, end })).toBe(true);
    expect(ok(channel.ProcessRequest, { type: "saveClose", ...call, end: "abort" })).toBe(false);
    expect(reply({ type: "saveClose", result: "saved", count: 2 })).toBe(true);
    expect(reply({ type: "saveClose", result: "removed", count: 0 })).toBe(true);
    expect(reply({ type: "saveClose", result: "saved" })).toBe(false);
  });

  test("the exported schemas name the three public results", () => {
    for (const name of ["OpenDifftoolResult", "OpenFileResult", "SaveFilesResult"]) expect({ name, exported: C[name] !== undefined || V[name] !== undefined }).toEqual({ name, exported: true });
  });
});
