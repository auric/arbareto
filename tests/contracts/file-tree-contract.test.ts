// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T007: the feature 014 File tree contracts, schema layer only (contract Δ1, Δ3, Δ5, Δ9, Δ10; data-model §4 to §7; plan.md D5, D6).

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import { printOrigin } from "../origin";
import * as envelope from "../../src/contracts/envelope";
import * as errors from "../../src/contracts/errors";
import { EXPORTED } from "../../src/contracts/export-schemas";
import * as limits from "../../src/contracts/limits";
import { OPERATIONS } from "../../src/contracts/operations";

printOrigin("../../src/contracts/envelope.ts", import.meta.dir);
printOrigin("../../src/contracts/errors.ts", import.meta.dir);
printOrigin("../../src/contracts/export-schemas.ts", import.meta.dir);
printOrigin("../../src/contracts/limits.ts", import.meta.dir);
printOrigin("../../src/contracts/operations.ts", import.meta.dir);

// The module namespaces give `undefined` for a missing export, so each case fails on its own before T008.
const L = limits as unknown as Record<string, number | undefined>;
const E = errors as unknown as Record<string, readonly string[] | undefined>;
const S = EXPORTED as unknown as Record<string, z.ZodType | undefined>;
const ok = (schema: string, value: unknown) => S[schema]?.safeParse(value).success ?? false;

const OID = "0123456789abcdef0123456789abcdef01234567";
const id = () => crypto.randomUUID();
const b64 = (text: string) => Buffer.from(text).toString("base64");
const gen = () => ({ repositoryId: id(), repositoryGeneration: 3 });
const read = (operation: string, payload: unknown, target: Record<string, unknown> = gen()) => {
  const result = envelope.validateRequest({ version: 1, sessionId: id(), requestId: id(), operation, ...target, payload }, "renderer");
  return result.ok ? "ok" : result.code;
};
const OPTIONS = { ignoreWhitespace: false, detectMoves: false, detectCopies: false, ignoreList: false };

const FOLDER_REASONS = ["STATUS_LISTING_BYTES", "STATUS_LISTING_RECORDS", "FILE_TREE_RETAINED_RECORDS", "COMMIT_CHANGES_RESULT_BYTES"];
const entry = (record: number, kind = "file", name = `f${record}`) => ({ record, kind, nameBytes: b64(name) });
const complete = { state: "complete" };
const limited = (reason: string, shown = 0) => ({ state: "limited", code: "OUTPUT_LIMIT", reason, shown });
const folder = (folderId: string, pathBytes: string, entries: unknown[], completeness: unknown = complete) => ({ folderId, pathBytes, entries, completeness });

describe("contract Δ5 bounds", () => {
  test("the File tree bounds have their contract values", () => {
    expect(L.FILE_TREE_RETAINED_RECORDS).toBe(100_000);
    expect(L.FILE_TREE_REVEAL_DEPTH).toBe(64);
  });

  test("the reused bounds keep their values", () => {
    expect(limits.STATUS_LISTING_RECORDS).toBe(100_000);
    expect(limits.STATUS_LISTING_BYTES).toBe(32 * 1024 * 1024);
    expect(limits.COMMIT_CHANGES_RESULT_BYTES).toBe(8 * 1024 * 1024);
    expect(limits.BLAME_FILE_BYTES).toBe(4 * 1024 * 1024);
    expect(limits.BLAME_FILE_LINES).toBe(100_000);
  });

  test("each new bound is an OUTPUT_LIMIT reason", () => {
    for (const reason of ["FILE_TREE_RETAINED_RECORDS", "FILE_TREE_REVEAL_DEPTH"]) expect(envelope.Completeness.safeParse({ state: "limited", code: "OUTPUT_LIMIT", reason }).success).toBe(true);
  });
});

describe("contract Δ9 reasons", () => {
  test("OUTPUT_LIMIT gains the File tree reasons", () => {
    expect([...(E.FILE_TREE_OUTPUT_LIMIT_REASONS ?? [])]).toEqual(["FILE_TREE_RETAINED_RECORDS", "FILE_TREE_REVEAL_DEPTH"]);
    for (const reason of E.FILE_TREE_OUTPUT_LIMIT_REASONS ?? []) expect(Object.keys(limits)).toContain(reason);
  });

  test("readTreeFile has exactly its contract reasons", () => {
    expect([...(E.TREE_FILE_REASONS ?? [])]).toEqual(["binary", "size", "lines", "path", "submodule"]);
  });
});

describe("contract Δ1 and Δ3 requests", () => {
  test("the operation list holds readTree and readTreeFile", () => {
    expect(OPERATIONS).toEqual(expect.arrayContaining(["readTree", "readTreeFile"]));
  });

  test("readTree takes both payloads", () => {
    expect(read("readTree", { viewId: id(), oid: OID })).toBe("ok");
    expect(read("readTree", { viewId: id(), oid: OID, reveal: "src/a.ts" })).toBe("ok");
    expect(read("readTree", { treeId: id(), folderId: id(), record: 0 })).toBe("ok");
    expect(read("readTree", { treeId: id(), folderId: id(), record: limits.STATUS_LISTING_RECORDS - 1 })).toBe("ok");
  });

  // Data-model §5: the service gives OUTPUT_LIMIT above 64 components, so the schema takes a deeper reveal.
  test("the schema leaves the reveal depth and form to the service", () => {
    expect(read("readTree", { viewId: id(), oid: OID, reveal: Array.from({ length: 65 }, () => "a").join("/") })).toBe("ok");
    expect(read("readTree", { viewId: id(), oid: OID, reveal: "/a" })).toBe("ok");
  });

  test("a mixed, incomplete, or unknown readTree payload gives INVALID_REQUEST", () => {
    expect(read("readTree", { viewId: id(), oid: OID, treeId: id() })).toBe("INVALID_REQUEST");
    expect(read("readTree", { viewId: id() })).toBe("INVALID_REQUEST");
    expect(read("readTree", { treeId: id(), folderId: id() })).toBe("INVALID_REQUEST");
    expect(read("readTree", { treeId: id(), folderId: id(), record: -1 })).toBe("INVALID_REQUEST");
    expect(read("readTree", { treeId: id(), folderId: id(), record: limits.STATUS_LISTING_RECORDS })).toBe("INVALID_REQUEST");
    expect(read("readTree", { viewId: id(), oid: OID, reveal: 3 })).toBe("INVALID_REQUEST");
    expect(read("readTree", { viewId: id(), oid: OID, size: true })).toBe("INVALID_REQUEST");
  });

  // Contract Δ3: every tree request carries the generation, as the 005 reads do.
  test("each tree request needs repositoryGeneration", () => {
    expect(read("readTree", { viewId: id(), oid: OID }, { repositoryId: id() })).toBe("INVALID_REQUEST");
    expect(read("readTreeFile", { treeId: id(), folderId: id(), record: 0 }, { repositoryId: id() })).toBe("INVALID_REQUEST");
  });

  test("readTreeFile takes one tree entry", () => {
    expect(read("readTreeFile", { treeId: id(), folderId: id(), record: 4 })).toBe("ok");
    expect(read("readTreeFile", { treeId: id(), folderId: id() })).toBe("INVALID_REQUEST");
    expect(read("readTreeFile", { treeId: id(), folderId: id(), record: 4, kind: "file" })).toBe("INVALID_REQUEST");
  });

  test("readBlame takes the BlameTreeFile source", () => {
    expect(read("readBlame", { source: { treeId: id(), folderId: id(), record: 2 }, options: OPTIONS })).toBe("ok");
    expect(read("readBlame", { source: { treeId: id(), folderId: id() }, options: OPTIONS })).toBe("INVALID_REQUEST");
    expect(read("readBlame", { source: { treeId: id(), folderId: id(), record: 2, changesId: id() }, options: OPTIONS })).toBe("INVALID_REQUEST");
  });
});

describe("contract Δ3 readTree result", () => {
  const root = id();
  const src = id();
  const rootFolder = folder(root, "", [entry(0, "folder", "src"), entry(1)]);
  const srcFolder = folder(src, b64("src"), [entry(0, "executable"), entry(1, "link"), entry(2, "submodule")]);
  const tree = (folders: unknown[], revealed?: unknown) => ({ treeId: id(), oid: OID, folders, ...(revealed === undefined ? {} : { revealed }) });

  test("a tree round-trips with each revealed state and without one", () => {
    const values = [tree([rootFolder, srcFolder], { folderId: src, record: 2 }), tree([rootFolder], "absent"), tree([srcFolder])];
    values.push(tree([rootFolder, folder(src, b64("src"), [], limited("STATUS_LISTING_RECORDS"))], { state: "limited", folderId: src }));
    for (const value of values) {
      expect(ok("read-tree-result", value)).toBe(true);
      expect(S["read-tree-result"]?.parse(JSON.parse(JSON.stringify(value)))).toEqual(value);
    }
  });

  test("an entry has one of five kinds and no size field", () => {
    for (const kind of ["folder", "file", "executable", "link", "submodule"]) expect(ok("read-tree-result", tree([folder(root, "", [entry(0, kind)])]))).toBe(true);
    expect(ok("read-tree-result", tree([folder(root, "", [entry(0, "tree")])]))).toBe(false);
    expect(ok("read-tree-result", tree([folder(root, "", [{ ...entry(0), size: 12 }])]))).toBe(false);
    expect(ok("read-tree-result", tree([folder(root, "", [{ ...entry(0), oid: OID }])]))).toBe(false);
  });

  test("a limited folder takes each of the four folder reasons with shown 0 and no entries", () => {
    for (const reason of FOLDER_REASONS) expect(ok("read-tree-result", tree([folder(root, "", [], limited(reason))], { state: "limited", folderId: root }))).toBe(true);
  });

  test("a limited folder without a reason, with FILE_TREE_REVEAL_DEPTH, with shown not the entry count, or with entries is invalid", () => {
    expect(ok("read-tree-result", tree([folder(root, "", [], { state: "limited", code: "OUTPUT_LIMIT", shown: 0 })]))).toBe(false);
    expect(ok("read-tree-result", tree([folder(root, "", [], limited("FILE_TREE_REVEAL_DEPTH"))]))).toBe(false);
    expect(ok("read-tree-result", tree([folder(root, "", [], limited("STATUS_LISTING_BYTES", 1))]))).toBe(false);
    expect(ok("read-tree-result", tree([folder(root, "", [entry(0)], limited("STATUS_LISTING_BYTES", 1))]))).toBe(false);
  });

  test("a revealed state names a folder of the result, and limited names a limited folder", () => {
    expect(ok("read-tree-result", tree([rootFolder], { folderId: src, record: 0 }))).toBe(false);
    expect(ok("read-tree-result", tree([rootFolder], { folderId: root, record: 9 }))).toBe(false);
    expect(ok("read-tree-result", tree([rootFolder], { state: "limited", folderId: root }))).toBe(false);
    expect(ok("read-tree-result", tree([rootFolder], { state: "absent" }))).toBe(false);
  });

  test("a result holds at most the reveal depth plus one folders", () => {
    const many = (n: number) => Array.from({ length: n }, () => folder(id(), b64("a"), []));
    expect(ok("read-tree-result", tree(many(65)))).toBe(true);
    expect(ok("read-tree-result", tree(many(66)))).toBe(false);
  });

  test("the refusals are the OBJECT_MISSING remedy and the reveal depth", () => {
    expect(ok("read-tree-result", { remedy: { text: "Fetch the missing objects." } })).toBe(true);
    expect(ok("read-tree-result", { reason: "FILE_TREE_REVEAL_DEPTH" })).toBe(true);
    expect(ok("read-tree-result", { reason: "STATUS_LISTING_BYTES" })).toBe(false);
  });
});

describe("data-model §6 readTreeFile result", () => {
  const file = { commit: OID, pathBytes: b64("src/a.ts"), kind: "file" };

  test("content with lines, or a reason, round-trips", () => {
    const values: object[] = [{ ...file, content: b64("a\nb\n"), lines: 2 }, { ...file, kind: "executable", content: "", lines: 0 }, { ...file, kind: "submodule", reason: "submodule", oid: OID }];
    for (const reason of ["binary", "size", "lines", "path"]) values.push({ ...file, reason });
    for (const value of values) {
      expect(ok("read-tree-file-result", value)).toBe(true);
      expect(S["read-tree-file-result"]?.parse(JSON.parse(JSON.stringify(value)))).toEqual(value);
    }
  });

  test("content and reason exclude each other, and only a submodule has the reason submodule", () => {
    expect(ok("read-tree-file-result", { ...file, content: b64("a"), lines: 1, reason: "binary" })).toBe(false);
    expect(ok("read-tree-file-result", { ...file, content: b64("a") })).toBe(false);
    expect(ok("read-tree-file-result", file)).toBe(false);
    expect(ok("read-tree-file-result", { ...file, reason: "submodule", oid: OID })).toBe(false);
    expect(ok("read-tree-file-result", { ...file, kind: "submodule", reason: "submodule" })).toBe(false);
    expect(ok("read-tree-file-result", { ...file, reason: "binary", oid: OID })).toBe(false);
    expect(ok("read-tree-file-result", { ...file, kind: "submodule", reason: "binary", oid: OID })).toBe(false);
    expect(ok("read-tree-file-result", { ...file, kind: "folder", reason: "binary" })).toBe(false);
  });

  test("content stays within BLAME_FILE_BYTES and lines within BLAME_FILE_LINES", () => {
    expect(ok("read-tree-file-result", { ...file, content: Buffer.alloc(limits.BLAME_FILE_BYTES).toString("base64"), lines: 1 })).toBe(true);
    expect(ok("read-tree-file-result", { ...file, content: Buffer.alloc(limits.BLAME_FILE_BYTES + 1).toString("base64"), lines: 1 })).toBe(false);
    expect(ok("read-tree-file-result", { ...file, content: b64("a"), lines: limits.BLAME_FILE_LINES + 1 })).toBe(false);
  });

  test("the OBJECT_MISSING remedy is a result", () => {
    expect(ok("read-tree-file-result", { remedy: { text: "Fetch the missing objects." } })).toBe(true);
  });
});

// Contract Δ10: the vector files. Each invalid result vector carries a repair, so a second fault cannot mask the named one.
describe("contract Δ10 vectors", () => {
  const dir = join(import.meta.dir, "..", "vectors");
  const load = (kind: string) =>
    readdirSync(join(dir, kind))
      .filter((name) => /^(history-path|file-tree)-.*\.json$/.test(name))
      .map((name) => ({ name, vector: JSON.parse(readFileSync(join(dir, kind, name), "utf8")) as { schema: string; text: string; repair?: Record<string, unknown> } }));
  const valid = load("valid");
  const invalid = load("invalid");
  const payloads = (list: typeof valid, operation: string) => list.map((v) => JSON.parse(v.vector.text)).filter((t) => t.operation === operation).map((t) => t.payload);

  test("the request vectors cover each contract case", () => {
    const search = payloads(valid, "searchHistory");
    expect(search.map((p) => p.paths?.length)).toEqual(expect.arrayContaining([1, 32]));
    expect(search.some((p) => p.text !== undefined && p.paths !== undefined)).toBe(true);
    const refused = payloads(invalid, "searchHistory");
    expect(refused.map((p) => p.paths?.length)).toEqual(expect.arrayContaining([undefined, 0, 33]));
    expect(refused.some((p) => p.paths?.some((x: unknown) => typeof x !== "string"))).toBe(true);
    expect(refused.some((p) => Object.keys(p).some((k) => !["viewId", "text", "paths"].includes(k)))).toBe(true);
    const tree = payloads(valid, "readTree");
    expect(tree.some((p) => "viewId" in p) && tree.some((p) => "reveal" in p) && tree.some((p) => "treeId" in p)).toBe(true);
    expect(payloads(valid, "readTreeFile")).not.toHaveLength(0);
    expect(payloads(valid, "readBlame").some((p) => "treeId" in p.source)).toBe(true);
  });

  test("the result vectors cover the three revealed states and the four folder reasons", () => {
    const results = valid.filter((v) => v.vector.schema === "read-tree-result").map((v) => JSON.parse(v.vector.text));
    const revealed = results.map((r) => (r.revealed === undefined ? undefined : typeof r.revealed === "string" ? r.revealed : (r.revealed.state ?? "entry")));
    expect(revealed).toEqual(expect.arrayContaining(["entry", "absent", "limited"]));
    const reasons = results.flatMap((r) => (r.folders ?? []).map((f: { completeness: { reason?: string } }) => f.completeness.reason));
    expect(reasons).toEqual(expect.arrayContaining(FOLDER_REASONS));
    expect(valid.some((v) => v.vector.schema === "read-tree-file-result")).toBe(true);
  });

  test.each(invalid.filter((v) => v.vector.schema !== "renderer-envelope").map((v) => [v.name, v.vector] as const))("%s passes after the repair of its named fault", (_name, vector) => {
    expect(vector.repair).toBeDefined();
    const copy = JSON.parse(vector.text);
    for (const [path, value] of Object.entries(vector.repair ?? {})) {
      const keys = path.split(".");
      const last = keys.pop()!;
      const parent = keys.reduce((node, key) => node[key], copy);
      if (value === null) delete parent[last];
      else parent[last] = value;
    }
    expect(ok(vector.schema, copy)).toBe(true);
  });
});
