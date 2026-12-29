// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T006: the feature 026 `searchFiles` and `readWorkingFile` contracts, schema layer and text checks (data-model §1 to §6, contract Δ1 to Δ3).

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import * as envelope from "../../src/contracts/envelope";
import { EXPORTED } from "../../src/contracts/export-schemas";
import { filterText } from "../../src/contracts/filter-text";
import * as limits from "../../src/contracts/limits";
import { OPERATIONS } from "../../src/contracts/operations";

printOrigin("../../src/contracts/envelope.ts", import.meta.dir);
printOrigin("../../src/contracts/filter-text.ts", import.meta.dir);

const L = limits as unknown as Record<string, number | undefined>;
const S = EXPORTED as unknown as Record<string, { safeParse(v: unknown): { success: boolean } } | undefined>;
const ok = (schema: string, value: unknown) => S[schema]?.safeParse(value).success ?? false;
const OID = "0123456789abcdef0123456789abcdef01234567";
const id = () => crypto.randomUUID();
const b64 = (bytes: string | Uint8Array) => Buffer.from(bytes).toString("base64");
const gen = () => ({ repositoryId: id(), repositoryGeneration: 3 });
const read = (operation: string, payload: unknown, target: Record<string, unknown> = gen()) => {
  const result = envelope.validateRequest({ version: 1, sessionId: id(), requestId: id(), operation, ...target, payload }, "renderer");
  return result.ok ? "ok" : result.code;
};
const run = (over: Record<string, unknown> = {}) => ({ scope: { kind: "commit", viewId: id(), oid: OID }, text: "login(", mode: "fixed", matchCase: false, includeUntracked: false, ...over });
const match = (over: Record<string, unknown> = {}) => ({ line: 1, column: 1, lineBytes: b64("x"), shortened: false, ...over });
const result = (over: Record<string, unknown> = {}) => ({
  searchId: id(),
  scope: { kind: "workingTree" },
  groups: [{ pathBytes: b64("a.txt"), pathText: "a.txt", matches: [match()] }],
  matchCount: 1,
  fileCount: 1,
  state: { kind: "complete" },
  stderrText: null,
  ...over,
});

describe("data-model §4 bounds", () => {
  test("the 026 bounds have their contract values; the reused bounds keep theirs", () => {
    expect([L.SEARCH_MATCHES, L.SEARCH_OUTPUT_BYTES, L.SEARCH_LINE_BYTES, L.SEARCH_STDERR_BYTES, L.SEARCH_RESULT_BYTES]).toEqual([10_000, 64 * 1024 * 1024, 1024, 4096, 8 * 1024 * 1024]);
    expect([limits.FILTER_TEXT_BYTES, limits.BLAME_FILE_BYTES, limits.BLAME_FILE_LINES]).toEqual([1024, 4 * 1024 * 1024, 100_000]);
  });
  test("the operation list holds searchFiles and readWorkingFile", () => {
    expect(OPERATIONS).toEqual(expect.arrayContaining(["searchFiles", "readWorkingFile"]));
  });
});

describe("data-model §1 SearchRequest", () => {
  test("the probe form, both scopes, and both modes are valid", () => {
    expect(read("searchFiles", { probeOnly: true })).toBe("ok");
    expect(read("searchFiles", run())).toBe("ok");
    expect(read("searchFiles", run({ scope: { kind: "workingTree" }, includeUntracked: true, mode: "regex", matchCase: true }))).toBe("ok");
  });
  test("includeUntracked with a commit scope, empty text, unknown fields, a probe with more fields, and a short OID are INVALID_REQUEST", () => {
    expect(read("searchFiles", run({ includeUntracked: true }))).toBe("INVALID_REQUEST");
    expect(read("searchFiles", run({ text: "" }))).toBe("INVALID_REQUEST");
    expect(read("searchFiles", run({ extra: 1 }))).toBe("INVALID_REQUEST");
    expect(read("searchFiles", { probeOnly: true, text: "x" })).toBe("INVALID_REQUEST");
    expect(read("searchFiles", { probeOnly: false })).toBe("INVALID_REQUEST");
    expect(read("searchFiles", run({ scope: { kind: "commit", viewId: id(), oid: "abc" } }))).toBe("INVALID_REQUEST");
    expect(read("searchFiles", run({ scope: { kind: "workingTree", viewId: id() } }))).toBe("INVALID_REQUEST");
    expect(read("searchFiles", run({ mode: "extended" }))).toBe("INVALID_REQUEST");
    expect(read("searchFiles", run(), { repositoryId: id() })).toBe("INVALID_REQUEST");
  });
});

describe("spec FR-010 text refusals (002 FR-026, FR-028)", () => {
  const max = limits.FILTER_TEXT_BYTES;
  test("1,024 bytes pass and 1,025 bytes refuse with length", () => {
    expect(filterText("a".repeat(max), max).kind).toBe("search");
    expect(filterText("a".repeat(max + 1), max)).toEqual({ kind: "refused", reason: "length", found: null });
    expect(filterText("є".repeat(max / 2 + 1), max, false)).toEqual({ kind: "refused", reason: "length", found: null });
  });
  test("LF, CR, and NUL refuse in both modes and name the character", () => {
    for (const quoteEnd of [true, false]) {
      expect(filterText("a\nb", max, quoteEnd)).toEqual({ kind: "refused", reason: "line-break", found: "\n" });
      expect(filterText("a\rb", max, quoteEnd)).toEqual({ kind: "refused", reason: "line-break", found: "\r" });
      expect(filterText("a\0b", max, quoteEnd)).toEqual({ kind: "refused", reason: "nul", found: "\0" });
    }
  });
  test("backslash-E refuses in fixed mode and passes in regex mode", () => {
    expect(filterText("a\\Eb", max)).toEqual({ kind: "refused", reason: "quote-end", found: "\\E" });
    expect(filterText("a\\Eb", max, false)).toEqual({ kind: "search", text: "a\\Eb" });
    expect(filterText("a\\eb", max).kind).toBe("search");
  });
});

describe("data-model §2, §3, §5 results", () => {
  test("a complete, limited, and empty result fit", () => {
    expect(ok("search-files-result", result())).toBe(true);
    for (const reason of ["SEARCH_MATCHES", "SEARCH_OUTPUT_BYTES", "SEARCH_RESULT_BYTES"]) expect(ok("search-files-result", result({ state: { kind: "limited", reason }, stderrText: "warning" }))).toBe(true);
    expect(ok("search-files-result", result({ groups: [], matchCount: 0, fileCount: 0, state: { kind: "noMatches" } }))).toBe(true);
  });
  test("wrong counts, an empty group, a zero line, a long kept line, and a long stderr do not fit", () => {
    expect(ok("search-files-result", result({ matchCount: 2 }))).toBe(false);
    expect(ok("search-files-result", result({ groups: [], matchCount: 0, fileCount: 0 }))).toBe(false);
    expect(ok("search-files-result", result({ groups: [{ pathBytes: b64("a"), pathText: "a", matches: [] }], matchCount: 0 }))).toBe(false);
    expect(ok("search-files-result", result({ groups: [{ pathBytes: b64("a"), pathText: null, matches: [match({ line: 0 })] }] }))).toBe(false);
    expect(ok("search-files-result", result({ groups: [{ pathBytes: b64("a"), pathText: null, matches: [match({ lineBytes: b64(new Uint8Array(1025)) })] }] }))).toBe(false);
    expect(ok("search-files-result", result({ stderrText: "x".repeat(4097) }))).toBe(false);
  });
  test("the probe answer, a failed search with stderr, and the refusal reasons fit", () => {
    expect(ok("search-files-result", { installationId: id(), fixed: "pass", regex: "fail" })).toBe(true);
    expect(ok("search-files-result", { installationId: id(), fixed: "pass", regex: "unknown" })).toBe(true);
    expect(ok("search-files-result", { installationId: id(), fixed: "unknown", regex: "pass" })).toBe(false);
    expect(ok("search-files-result", { stderrText: "fatal: x" })).toBe(true);
    for (const reason of ["line-break", "nul", "quote-end", "length", "matching", "regex"]) expect(ok("search-files-result", { reason })).toBe(true);
    expect(ok("search-files-result", { reason: "path" })).toBe(false);
  });
});

describe("data-model §6 readWorkingFile", () => {
  const req = (over: Record<string, unknown> = {}) => ({ pathBytes: b64("a.txt"), line: 3, expectedLineBytes: b64("x"), shortened: false, ...over });
  test("the request takes 1,024 kept bytes, not 1,025; line 0 and unknown fields refuse", () => {
    expect(read("readWorkingFile", req())).toBe("ok");
    expect(read("readWorkingFile", req({ expectedLineBytes: b64(new Uint8Array(1024)), shortened: true }))).toBe("ok");
    expect(read("readWorkingFile", req({ expectedLineBytes: b64(new Uint8Array(1025)) }))).toBe("INVALID_REQUEST");
    expect(read("readWorkingFile", req({ line: 0 }))).toBe("INVALID_REQUEST");
    expect(read("readWorkingFile", req({ pathBytes: "" }))).toBe("INVALID_REQUEST");
    expect(read("readWorkingFile", req({ more: true }))).toBe("INVALID_REQUEST");
  });
  test("a text result carries content, lines, and lineState; the other states carry none", () => {
    const base = { pathBytes: b64("a.txt") };
    expect(ok("read-working-file-result", { ...base, state: "text", content: b64("a\n"), lines: 1, lineState: "same" })).toBe(true);
    for (const state of ["tooLarge", "tooManyLines", "link", "missing"]) {
      expect(ok("read-working-file-result", { ...base, state })).toBe(true);
      expect(ok("read-working-file-result", { ...base, state, lineState: "same" })).toBe(false);
    }
    expect(ok("read-working-file-result", { ...base, state: "text", content: b64("a"), lines: 1 })).toBe(false);
  });
});
