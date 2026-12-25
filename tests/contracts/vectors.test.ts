// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { NativeFirstEnvelope, validateRequest } from "../../src/contracts/envelope";
import { DICTIONARY_UNAVAILABLE_REASONS } from "../../src/contracts/errors";
import { EXPORTED } from "../../src/contracts/export-schemas";
import { decodeStrictJson } from "../../src/contracts/strict-json";

printOrigin("../../src/contracts/envelope.ts", import.meta.dir);
printOrigin("../../src/contracts/export-schemas.ts", import.meta.dir);
printOrigin("../../src/contracts/strict-json.ts", import.meta.dir);

// The same files run in `src-tauri/src/schema.rs`. Each holds `schema` (a file stem of `src/contracts/schemas/`), `text`, and `expected`.
// An optional `platform` (`windows` or `posix`) limits a vector to the hosts of that platform.
interface Vector {
  schema: string;
  text: string;
  expected: string;
  platform?: string;
  // Dot paths to values that fix only the named fault. `null` deletes the key or the array item.
  repair?: Record<string, unknown>;
}

const PLATFORMS = ["windows", "posix"];
const HOST_PLATFORM = process.platform === "win32" ? "windows" : "posix";

// Every invalid vector of these schemas carries `repair`. The repaired text must pass, so a second fault cannot mask the named one.
// Feature 004 T034 adds the workbench result schemas, and T060 the worktree and Git settings result schemas. Contract Δ3 adds the `reviewCommit` result schema.
// Feature 005 T002 adds its result schemas.
const INSPECTION_RESULTS = ["read-commit-changes-result", "read-commit-file-result", "read-blame-result", "read-ignore-file-result", "preview-ignore-result", "open-submodule-result", "reveal-path-result", "read-submodule-change-result", "read-submodule-work-result"];
const FAULT_SCHEMAS = [
  "registration-result",
  "open-recent-repository-result",
  "recent-repositories-result",
  "review-workbench-result",
  "run-workbench-result",
  "read-branches-result",
  "read-worktrees-result",
  "read-git-settings-result",
  "review-commit-result",
  ...INSPECTION_RESULTS,
  // Feature 015 contract Δ10.
  "read-stashes-result",
];

function repaired(value: unknown, repair: Record<string, unknown>): unknown {
  const copy = structuredClone(value) as Record<string, unknown>;
  for (const [path, replacement] of Object.entries(repair)) {
    const keys = path.split(".");
    const last = keys.pop()!;
    const parent = keys.reduce<Record<string, unknown>>((node, key) => node[key] as Record<string, unknown>, copy);
    if (replacement !== null) parent[last] = replacement;
    else if (Array.isArray(parent)) parent.splice(Number(last), 1);
    else delete parent[last];
  }
  return copy;
}

const ROOT = join(import.meta.dir, "..", "vectors");
const vectors = (["valid", "invalid"] as const).flatMap((kind) =>
  readdirSync(join(ROOT, kind))
    .filter((name) => name.endsWith(".json"))
    .map((name) => ({ kind, name, vector: JSON.parse(readFileSync(join(ROOT, kind, name), "utf8")) as Vector })),
);

// The strict decoder runs first, as in the service. Envelopes then take the contract §1 code order.
function check({ schema, text }: Vector): string {
  const decoded = decodeStrictJson(new TextEncoder().encode(text));
  if (!decoded.ok) return decoded.code;
  if (schema === "renderer-envelope" || schema === "service-envelope") {
    const result = validateRequest(decoded.value, schema === "renderer-envelope" ? "renderer" : "service");
    return result.ok ? "valid" : result.code;
  }
  if (schema === "native-first-envelope") {
    const result = validateRequest(decoded.value, "renderer");
    if (!result.ok) return result.code;
    return NativeFirstEnvelope.safeParse(decoded.value).success ? "valid" : "INVALID_REQUEST";
  }
  const exported = EXPORTED[schema as keyof typeof EXPORTED];
  if (!exported) throw new Error(`no exported schema ${schema}`);
  return exported.safeParse(decoded.value).success ? "valid" : "INVALID_REQUEST";
}

describe("golden vectors", () => {
  test("both folders hold vectors, and each file states a valid expectation", () => {
    expect(vectors.filter((v) => v.kind === "valid").length).toBeGreaterThan(0);
    expect(vectors.filter((v) => v.kind === "invalid").length).toBeGreaterThan(0);
    for (const { kind, vector } of vectors) expect(vector.expected === "valid").toBe(kind === "valid");
  });

  test("each platform field names windows or posix", () => {
    const wrong = vectors.filter(({ vector }) => vector.platform !== undefined && !PLATFORMS.includes(vector.platform));
    expect(wrong.map(({ kind, name }) => `${kind}/${name}`)).toEqual([]);
  });

  const runs = (vector: Vector) => vector.platform === undefined || vector.platform === HOST_PLATFORM;
  const rows = (on: boolean) => vectors.filter((v) => runs(v.vector) === on).map((v) => [`${v.kind}/${v.name}`, v.vector] as const);
  test.each(rows(true))("%s", (_name, vector) => {
    expect(check(vector)).toBe(vector.expected);
  });
  test.skip.each(rows(false))("%s (other platform)", () => {});

  // Feature 002 contract Δ10: vectors for the five operations and their results.
  test("each feature 002 operation has a valid request vector, and each of its result schemas has valid and invalid vectors", () => {
    const operations = vectors.filter(({ kind, vector }) => kind === "valid" && vector.schema === "renderer-envelope").map(({ vector }) => JSON.parse(vector.text).operation);
    expect(operations).toEqual(expect.arrayContaining(["openHistory", "loadHistory", "readHistoryRows", "searchHistory", "closeHistory"]));
    for (const schema of ["open-history-result", "load-history-result", "read-history-rows-result", "search-history-result"]) {
      for (const kind of ["valid", "invalid"]) expect(vectors.some((v) => v.kind === kind && v.vector.schema === schema)).toBe(true);
    }
  });

  // Feature 003 contract Δ10: vectors for the new operations, codes, policies, and private requests.
  test("each feature 003 operation, code, policy, and private request has a valid vector", () => {
    const texts = (schema: string) => vectors.filter(({ kind, vector }) => kind === "valid" && vector.schema === schema).map(({ vector }) => JSON.parse(vector.text) as Record<string, unknown>);
    const operations = [...texts("renderer-envelope"), ...texts("service-envelope")].map((t) => t.operation);
    const added = ["readTracking", "reviewSync", "sync", "clone", "connectInTerminal", "readSyncSettings", "setSshClient", "setDefaultPullAction", "chooseSyncPath", "clearSyncPath", "launchPuttygen", "chooseCloneParent"];
    expect(operations).toEqual(expect.arrayContaining(added));
    expect(texts("response").map((t) => t.code)).toEqual(expect.arrayContaining(["SYNC_UNAVAILABLE", "PUSH_REJECTED", "PUTTY_UNAVAILABLE", "DESTINATION_NOT_EMPTY"]));
    expect(texts("process-request").map((t) => t.environmentPolicy)).toEqual(expect.arrayContaining(["remote", "integrate"]));
    expect(texts("process-request").map((t) => t.contextKind)).toContain("clone");
    for (const schema of ["process-request", "process-reply"]) expect(texts(schema).map((t) => t.type)).toEqual(expect.arrayContaining(["destinationFacts", "pageant", "terminal"]));
  });

  // Feature 003 contract Δ10: the shell reads these vectors in `src-tauri/src/schema.rs`.
  test("each feature 003 shell-read schema has its valid and invalid vectors", () => {
    const texts = (kind: string, schema: string) => vectors.filter((v) => v.kind === kind && v.vector.schema === schema).map(({ vector }) => JSON.parse(vector.text) as Record<string, unknown>);
    const operations = texts("valid", "native-first-envelope").map((t) => t.operation);
    expect(operations).toEqual(expect.arrayContaining(["clone", "readSyncSettings", "setSshClient", "setDefaultPullAction", "chooseSyncPath", "clearSyncPath", "launchPuttygen", "chooseCloneParent"]));
    expect(texts("invalid", "native-first-envelope").map((t) => t.operation)).toEqual(expect.arrayContaining(["clone", "chooseSyncPath", "chooseCloneParent"]));
    const started = (kind: string) => texts(kind, "mutation-request").map((t) => `${String(t.kind)}:${String(t.action ?? t.direction ?? "")}`);
    expect(started("valid")).toEqual(expect.arrayContaining(["sync:pull", "applyFile:resolve"]));
    expect(started("invalid")).toEqual(expect.arrayContaining(["sync:", "applyHunk:resolve"]));
    for (const kind of ["valid", "invalid"]) expect(texts(kind, "progress").map((t) => t.phase)).toContain("sync-fetch");
    const markers = texts("valid", "handshake").flatMap((t) => t.markers as { kind: string }[]);
    expect(markers.map((m) => m.kind)).toContain("sync");
    expect(texts("valid", "process-reply").filter((t) => t.type === "pageant").map((t) => t.result)).toContain("git");
  });

  // Feature 004 contract Δ10: vectors for the new operations, codes, phases, policy, contexts, private requests, and marker kinds.
  test("each feature 004 operation, code, phase, policy, context, private request, and marker kind has its vectors", () => {
    const texts = (kind: string, schema: string) => vectors.filter((v) => v.kind === kind && v.vector.schema === schema).map(({ vector }) => JSON.parse(vector.text) as Record<string, unknown>);
    const envelopes = ["renderer-envelope", "service-envelope", "native-first-envelope"].flatMap((schema) => texts("valid", schema));
    expect(envelopes.map((t) => t.operation)).toEqual(
      expect.arrayContaining(["readBranches", "readWorktrees", "readGitSettings", "reviewWorkbench", "runWorkbench", "applyFiles", "openWorktree", "revealPath", "setSwitchChoice", "chooseWorktreeFolder"]),
    );
    expect(texts("valid", "native-first-envelope").map((t) => t.operation)).toEqual(expect.arrayContaining(["openWorktree", "reviewWorkbench", "setSwitchChoice", "chooseWorktreeFolder"]));
    expect(texts("invalid", "native-first-envelope").map((t) => t.operation)).toEqual(expect.arrayContaining(["openWorktree", "reviewWorkbench", "setSwitchChoice", "revealPath", "chooseWorktreeFolder"]));
    for (const kind of ["valid", "invalid"]) expect(texts(kind, "choose-worktree-folder-result")).not.toHaveLength(0);
    expect(texts("valid", "service-envelope").map((t) => t.operation)).toContain("revealPath");
    expect(texts("valid", "response").map((t) => t.code)).toEqual(expect.arrayContaining(["WORKBENCH_UNAVAILABLE", "UNTRACKED_IN_WAY", "STASH_KEPT"]));
    expect(texts("valid", "progress").map((t) => t.phase)).toEqual(expect.arrayContaining(["stage-files", "config"]));
    expect(texts("invalid", "progress").map((t) => t.phase)).toEqual(expect.arrayContaining(["stage-files", "merge"]));
    const requests = texts("valid", "process-request");
    expect(requests.map((t) => t.environmentPolicy)).toContain("mergetool");
    expect(requests.map((t) => t.contextKind)).toEqual(expect.arrayContaining(["globalConfig", "worktreeAdd"]));
    expect(requests.some((t) => t.type === "destinationFacts" && "bootstrapId" in t)).toBe(true);
    // Feature 005 T057: `fileAppend` goes, so it has only invalid vectors.
    for (const schema of ["process-request", "process-reply"]) expect(texts("valid", schema).map((t) => t.type)).toContain("reveal");
    const started = (kind: string) => texts(kind, "mutation-request").map((t) => `${String(t.kind)}:${String(t.action ?? t.direction ?? "")}`);
    expect(started("valid")).toEqual(expect.arrayContaining(["workbench:choose-ours", "applyFiles:unstage"]));
    expect(started("invalid")).toEqual(expect.arrayContaining(["workbench:", "applyFiles:resolve"]));
    const markers = texts("valid", "handshake").flatMap((t) => t.markers as { kind: string }[]);
    expect(markers.map((m) => m.kind)).toEqual(expect.arrayContaining(["workbench", "applyFiles"]));
    // T034: the result schemas of the batch 2 actions. Feature 005 T057 removes the action `ignore`.
    const actions = (schema: string) => texts("valid", schema).map((t) => t.action ?? t.reason);
    expect(actions("review-workbench-result")).toEqual(expect.arrayContaining(["switch", "delete-branch", "merge", "rebase", "config-save", "untracked-in-way"]));
    expect(actions("run-workbench-result")).toEqual(expect.arrayContaining(["switch", "delete-branch", "merge", "rebase", "config-save"]));
    for (const schema of ["review-workbench-result", "run-workbench-result", "read-branches-result", "read-worktrees-result", "read-git-settings-result", "review-commit-result"]) for (const kind of ["valid", "invalid"]) expect({ schema, kind, count: texts(kind, schema).length > 0 }).toEqual({ schema, kind, count: true });
  });

  // Feature 005 contract Δ10: vectors for the new operations, codes, phases, private requests, replies, marker actions, and results.
  test("each feature 005 operation, code, phase, private request, reply, marker action, and result has its vectors", () => {
    const texts = (kind: string, schema: string) => vectors.filter((v) => v.kind === kind && v.vector.schema === schema).map(({ vector }) => JSON.parse(vector.text) as Record<string, unknown>);
    const operations = ["renderer-envelope", "service-envelope", "native-first-envelope"].flatMap((schema) => texts("valid", schema)).map((t) => t.operation);
    expect(operations).toEqual(expect.arrayContaining(["readCommitChanges", "readCommitFile", "readBlame", "readIgnoreFile", "previewIgnore", "openSubmodule", "readSubmoduleChange", "readSubmoduleWork"]));
    // Contract Δ3 (2026-10-31): both sources of `readSubmoduleChange` and each result state.
    const kinds = (kind: string) => texts(kind, "renderer-envelope").filter((t) => t.operation === "readSubmoduleChange").map((t) => (t.payload as { source: { kind: string } }).source.kind);
    expect(kinds("valid")).toEqual(expect.arrayContaining(["workspace", "commit"]));
    expect(texts("valid", "read-submodule-change-result").map((t) => (t.state as { state: string } | undefined)?.state ?? t.reason)).toEqual(expect.arrayContaining(["commits", "missing", "not-initialized", "single", "path"]));
    expect(texts("valid", "read-submodule-work-result").flatMap((t) => (t.entries as { state: string; reason?: string }[]).map((e) => e.reason ?? e.state))).toEqual(expect.arrayContaining(["checked", "not-initialized", "programs", "failed"]));
    expect(texts("valid", "read-submodule-work-result").every((t) => typeof t.limited === "number")).toBe(true);
    expect(texts("valid", "native-first-envelope").map((t) => t.operation)).toContain("openSubmodule");
    expect(texts("invalid", "native-first-envelope").map((t) => t.operation)).toContain("openSubmodule");
    const payloads = (kind: string) => texts(kind, "renderer-envelope").filter((t) => t.operation === "reviewWorkbench").map((t) => (t.payload as { action: string }).action);
    for (const kind of ["valid", "invalid"]) expect(payloads(kind)).toEqual(expect.arrayContaining(["delete", "ignore-save"]));
    expect(texts("valid", "response").map((t) => t.code)).toEqual(expect.arrayContaining(["BLAME_UNAVAILABLE", "SUBMODULE_UNAVAILABLE"]));
    expect(texts("valid", "progress").map((t) => t.phase)).toEqual(expect.arrayContaining(["blame", "delete-files", "ignore-save", "preview"]));
    expect(texts("invalid", "progress").map((t) => t.phase)).toEqual(expect.arrayContaining(["blame", "preview"]));
    for (const kind of ["valid", "invalid"]) {
      expect(texts(kind, "process-request").map((t) => t.type)).toEqual(expect.arrayContaining(["fileDelete", "fileReplace", "shadow"]));
      expect(texts(kind, "process-request").some((t) => t.type === "fileFacts" && "content" in t)).toBe(true);
      expect(texts(kind, "process-request").some((t) => t.type === "run" && t.contextKind === "ignorePreview")).toBe(true);
    }
    expect(texts("valid", "process-reply").map((t) => t.type)).toEqual(expect.arrayContaining(["fileDelete", "fileReplace", "shadow"]));
    expect(texts("valid", "process-reply").some((t) => t.type === "reveal" && t.result === "absent")).toBe(true);
    const started = (kind: string) => texts(kind, "mutation-request").map((t) => String(t.action ?? ""));
    expect(started("valid")).toEqual(expect.arrayContaining(["delete-files", "ignore-save-exclude"]));
    expect(started("invalid")).toContain("delete");
    const actions = (schema: string) => texts("valid", schema).map((t) => t.action ?? t.reason);
    expect(actions("review-workbench-result")).toEqual(expect.arrayContaining(["delete", "ignore-save", "ignore-changed", "no-recycle-bin"]));
    expect(actions("run-workbench-result")).toEqual(expect.arrayContaining(["delete", "ignore-save"]));
    // T057: the 004 action `ignore`, `fileAppend`, the reasons `ignore-exists` and `ignore-not-text`, and the markers `ignore-gitignore` and `ignore-exclude` give INVALID_REQUEST.
    for (const schema of ["process-request", "process-reply"]) {
      expect(texts("valid", schema).map((t) => t.type)).not.toContain("fileAppend");
      expect(texts("invalid", schema).map((t) => t.type)).toContain("fileAppend");
    }
    expect(payloads("valid")).not.toContain("ignore");
    expect(payloads("invalid")).toContain("ignore");
    for (const schema of ["review-workbench-result", "run-workbench-result"]) {
      expect(texts("valid", schema).map((t) => t.action)).not.toContain("ignore");
      expect(texts("invalid", schema).map((t) => t.action)).toContain("ignore");
    }
    const reasons = (kind: string) => texts(kind, "review-workbench-result").map((t) => t.reason);
    expect(reasons("invalid")).toEqual(expect.arrayContaining(["ignore-exists", "ignore-not-text"]));
    for (const reason of ["ignore-exists", "ignore-not-text"]) expect(reasons("valid")).not.toContain(reason);
    expect(started("invalid")).toEqual(expect.arrayContaining(["ignore-gitignore", "ignore-exclude"]));
    for (const action of ["ignore-gitignore", "ignore-exclude"]) expect(started("valid")).not.toContain(action);
    expect(texts("valid", "read-branches-result").some((t) => ((t.entries ?? []) as Record<string, unknown>[]).some((e) => "upstreamPresent" in e))).toBe(true);
    for (const schema of INSPECTION_RESULTS) for (const kind of ["valid", "invalid"]) expect({ schema, kind, count: texts(kind, schema).length > 0 }).toEqual({ schema, kind, count: true });
  });

  // Feature 006 contract Δ10: vectors for each new operation, the code, every reason, the phase, `spelling` in `readSyncSettings`, and the shell setting.
  test("each feature 006 operation, reason, phase, result, and the spelling setting has its vectors", () => {
    const texts = (kind: string, schema: string) => vectors.filter((v) => v.kind === kind && v.vector.schema === schema).map(({ vector }) => JSON.parse(vector.text) as Record<string, unknown>);
    const operations = (kind: string, schema: string) => texts(kind, schema).map((t) => t.operation);
    const service = ["listDictionaries", "readDictionary", "downloadDictionary", "importDictionary", "removeDictionary"];
    expect(operations("valid", "renderer-envelope")).toEqual(expect.arrayContaining([...service, "setSpelling", "openLicenceLink"]));
    expect(operations("valid", "service-envelope")).toEqual(expect.arrayContaining(service));
    expect(operations("invalid", "service-envelope")).toEqual(expect.arrayContaining(["readDictionary", "importDictionary", "setSpelling", "openLicenceLink"]));
    for (const kind of ["valid", "invalid"]) expect(operations(kind, "native-first-envelope")).toEqual(expect.arrayContaining(["importDictionary", "setSpelling", "openLicenceLink"]));
    expect(texts("valid", "response").map((t) => t.code)).toContain("DICTIONARY_UNAVAILABLE");
    const results = ["list-dictionaries-result", "read-dictionary-result", "dictionary-run-result", "remove-dictionary-result", "open-licence-link-result"];
    const reasons = new Set(results.flatMap((schema) => texts("valid", schema).map((t) => t.reason)));
    for (const reason of DICTIONARY_UNAVAILABLE_REASONS) expect({ reason, vector: reasons.has(reason) }).toEqual({ reason, vector: true });
    for (const kind of ["valid", "invalid"]) expect(texts(kind, "progress").map((t) => t.phase)).toContain("dictionary");
    for (const schema of results) for (const kind of ["valid", "invalid"]) expect({ schema, kind, count: texts(kind, schema).length > 0 }).toEqual({ schema, kind, count: true });
    for (const kind of ["valid", "invalid"]) expect(texts(kind, "sync-settings-result").some((t) => "spelling" in t)).toBe(true);
  });

  // Feature 007 contracts/release.md §5: `openReleaseLink`, its result, and its two codes.
  test("openReleaseLink, its result, and its codes have their vectors", () => {
    const texts = (kind: string, schema: string) => vectors.filter((v) => v.kind === kind && v.vector.schema === schema).map(({ vector }) => JSON.parse(vector.text) as Record<string, unknown>);
    const operations = (kind: string, schema: string) => texts(kind, schema).map((t) => t.operation);
    expect(operations("valid", "renderer-envelope")).toContain("openReleaseLink");
    expect(operations("invalid", "service-envelope")).toContain("openReleaseLink");
    for (const kind of ["valid", "invalid"]) expect(operations(kind, "native-first-envelope")).toContain("openReleaseLink");
    expect(texts("valid", "response").map((t) => t.code)).toEqual(expect.arrayContaining(["RELEASE_LINK_UNAVAILABLE", "RELEASE_LINK_OPEN_FAILED"]));
    for (const kind of ["valid", "invalid"]) expect(texts(kind, "open-release-link-result").length).toBeGreaterThan(0);
  });

  // Feature 018 contract Δ1 and Δ3: the command log operations, `saveTextFile`, and their results.
  test("readCommandLog, clearCommandLog, saveTextFile, and their results have their vectors", () => {
    const texts = (kind: string, schema: string) => vectors.filter((v) => v.kind === kind && v.vector.schema === schema).map(({ vector }) => JSON.parse(vector.text) as Record<string, unknown>);
    const operations = (kind: string, schema: string) => texts(kind, schema).map((t) => t.operation);
    for (const schema of ["renderer-envelope", "service-envelope"]) expect(operations("valid", schema)).toEqual(expect.arrayContaining(["readCommandLog", "clearCommandLog"]));
    expect(operations("valid", "renderer-envelope")).toContain("saveTextFile");
    expect(operations("invalid", "service-envelope")).toContain("saveTextFile");
    for (const kind of ["valid", "invalid"]) expect(operations(kind, "native-first-envelope")).toContain("saveTextFile");
    for (const schema of ["read-command-log-result", "save-text-file-result"]) for (const kind of ["valid", "invalid"]) expect({ schema, kind, count: texts(kind, schema).length > 0 }).toEqual({ schema, kind, count: true });
    expect(new Set(texts("valid", "save-text-file-result").map((t) => t.result))).toEqual(new Set(["saved", "canceled", "failed"]));
  });

  // Feature 027 contract Δ1 to Δ4: the operations, the signal, the busy reason, `networkFacts`, the event, and `backgroundFetch` in the settings result.
  test("each feature 027 operation, frame, and setting has its vectors", () => {
    const texts = (kind: string, schema: string) => vectors.filter((v) => v.kind === kind && v.vector.schema === schema).map(({ vector }) => JSON.parse(vector.text) as Record<string, unknown>);
    const operations = (kind: string, schema: string) => texts(kind, schema).map((t) => t.operation);
    for (const schema of ["renderer-envelope", "service-envelope"]) for (const kind of ["valid", "invalid"]) expect(operations(kind, schema)).toContain("setBackgroundTarget");
    expect(operations("invalid", "service-envelope")).toContain("setBackgroundFetch");
    for (const kind of ["valid", "invalid"]) expect(operations(kind, "native-first-envelope")).toContain("setBackgroundFetch");
    const minutes = texts("invalid", "native-first-envelope").filter((t) => t.operation === "setBackgroundFetch").map((t) => (t.payload as { minutes: number }).minutes);
    expect(minutes).toEqual(expect.arrayContaining([4, 1_441]));
    const background = (kind: string) => texts(kind, "mutation-request").filter((t) => "background" in t).map((t) => `${String(t.action)}:${String(t.background)}`);
    expect(background("valid")).toEqual(["fetch:true"]);
    expect(background("invalid")).toEqual(expect.arrayContaining(["push:true", "fetch:false"]));
    for (const kind of ["valid", "invalid"]) {
      expect(texts(kind, "signal").map((t) => t.type)).toEqual(expect.arrayContaining(["yield", "windowShown", "backgroundSettings"]));
      expect(texts(kind, "process-request").map((t) => t.type)).toContain("networkFacts");
      expect(texts(kind, "process-reply").map((t) => t.type)).toContain("networkFacts");
      expect(texts(kind, "mutation-reply").some((t) => "reason" in t)).toBe(true);
      expect(texts(kind, "event").length).toBeGreaterThan(0);
      expect(texts(kind, "sync-settings-result").some((t) => "backgroundFetch" in t)).toBe(true);
    }
    // G7 (user decision 2026-12-14): a failed event with its list, and an empty list.
    expect(texts("valid", "event").some((t) => Array.isArray(t.failures) && t.failures.length > 1)).toBe(true);
    expect(texts("invalid", "event").some((t) => Array.isArray(t.failures) && t.failures.length === 0)).toBe(true);
    // G8 (user decision 2026-12-14): a `fetched` and a `skipped` end event with the list, and an empty list.
    for (const outcome of ["fetched", "failed", "skipped"]) expect(texts("valid", "event").some((t) => t.outcome === outcome && Array.isArray(t.skipped))).toBe(true);
    expect(texts("invalid", "event").some((t) => Array.isArray(t.skipped) && t.skipped.length === 0)).toBe(true);
    // Orchestrator default 2026-12-14: a `helper` entry of the list carries its `value`.
    expect(texts("valid", "event").some((t) => Array.isArray(t.skipped) && t.skipped.some((s: Record<string, unknown>) => s.reason === "helper" && typeof s.value === "string"))).toBe(true);
  });

  // Feature 017 T008, contract Δ1 to Δ3 and Δ6: the payload vectors of each new action, and each reason of a merged row.
  test("each feature 017 action has its payload vectors, and each merged row reason has a vector", () => {
    const texts = (kind: string, schema: string) => vectors.filter((v) => v.kind === kind && v.vector.schema === schema).map(({ vector }) => JSON.parse(vector.text) as Record<string, unknown>);
    const payloads = (kind: string) => texts(kind, "renderer-envelope").filter((t) => t.operation === "reviewWorkbench" || t.operation === "reviewSync").map((t) => t.payload as { action: string; commits?: string[] });
    for (const kind of ["valid", "invalid"]) {
      expect(payloads(kind).map((p) => p.action)).toEqual(expect.arrayContaining(["delete-tag", "delete-merged-branches", "set-upstream", "unset-upstream", "push-tag", "delete-remote-tag"]));
      expect(payloads(kind).some((p) => p.action === "cherry-pick" && (p.commits?.length ?? 0) > 1)).toBe(true);
    }
    const rows = texts("valid", "review-workbench-result").filter((t) => t.action === "delete-merged-branches").flatMap((t) => (t.plan as { rows: { reason: string | null }[] }).rows);
    expect(rows.map((r) => r.reason)).toEqual(expect.arrayContaining(["other-worktree", "head-unresolved", "config-in-include", "letter-case", "invalid-name"]));
  });

  const faulted = vectors.filter(({ kind, vector }) => kind === "invalid" && FAULT_SCHEMAS.includes(vector.schema));
  test("each invalid vector of a fault schema carries its repair", () => {
    expect(faulted.filter(({ vector }) => vector.repair === undefined).map(({ name }) => name)).toEqual([]);
  });
  const faultRows = (on: boolean) => faulted.filter((v) => runs(v.vector) === on).map((v) => [`invalid/${v.name}`, v.vector] as const);
  test.each(faultRows(true))("%s passes after the repair of its named fault", (_name, vector) => {
    const exported = EXPORTED[vector.schema as keyof typeof EXPORTED];
    expect(exported.safeParse(repaired(JSON.parse(vector.text), vector.repair ?? {})).success).toBe(true);
  });
});
