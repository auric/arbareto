// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T008: feature 026 plan.md D2, the `git grep -z -n --column` record parser. Each vector also runs split into 1-byte and 7-byte frames.

import { describe, expect, test } from "bun:test";
import { grepParser, type GrepRecord } from "../../src/git-service/grep-parser";
import { printOrigin } from "../origin";

printOrigin("../../src/git-service/grep-parser.ts", import.meta.dir);

const OID = "0123456789abcdef0123456789abcdef01234567";
const enc = (s: string) => new TextEncoder().encode(s);
const rec = (name: string | Uint8Array, line: string, column: string, bytes: string | Uint8Array) => Buffer.concat([Buffer.from(name), Buffer.from([0]), Buffer.from(line), Buffer.from([0]), Buffer.from(column), Buffer.from([0]), Buffer.from(bytes), Buffer.from([0x0a])]);

// Parses `stream` in frames of `size` bytes. `size` 0: one frame.
function parse(stream: Uint8Array, prefix: string | null, size = 0) {
  const found: GrepRecord[] = [];
  const p = grepParser(prefix === null ? null : enc(prefix), (r) => found.push(r) > 0);
  const step = size === 0 ? stream.length || 1 : size;
  for (let at = 0; at < stream.length; at += step) p.push(stream.subarray(at, at + step));
  p.end();
  return { malformed: p.malformed, found: found.map((r) => [Buffer.from(r.path).toString("latin1"), r.line, r.column, Buffer.from(r.lineBytes).toString("latin1"), r.shortened]) };
}
const each = (stream: Uint8Array, prefix: string | null, check: (r: ReturnType<typeof parse>) => void) => {
  for (const size of [0, 1, 7]) check(parse(stream, prefix, size));
};

describe("valid vectors", () => {
  test("paths with ':', LF, a leading '-', and spaces keep their exact bytes after the <oid>: prefix", () => {
    const names = ["a:b.txt", "new\nline.txt", "-dash.txt", "sp ace.txt", "c:"];
    const stream = Buffer.concat(names.map((n, i) => rec(`${OID}:${n}`, String(i + 1), "2", "x y")));
    each(stream, `${OID}:`, (r) => {
      expect(r.malformed).toBe(false);
      expect(r.found).toEqual(names.map((n, i) => [n, i + 1, 2, "x y", false]));
    });
  });
  test("a CRLF line keeps its CR, NUL inside a line stays, and an empty line gives empty bytes", () => {
    const stream = Buffer.concat([rec("a.txt", "1", "1", "find\r"), rec("a.txt", "2", "3", Buffer.from([0x61, 0x00, 0x62])), rec("b.txt", "9", "1", "")]);
    each(stream, null, (r) => expect(r).toEqual({ malformed: false, found: [["a.txt", 1, 1, "find\r", false], ["a.txt", 2, 3, "a\0b", false], ["b.txt", 9, 1, "", false]] }));
  });
  test("a 70,000-byte line keeps 1,024 bytes and `shortened`; 1,024 bytes exactly are not shortened", () => {
    const long = "z".repeat(70_000);
    const exact = "y".repeat(1024);
    const stream = Buffer.concat([rec("a", "1", "69999", long), rec("a", "2", "1", exact), rec("a", "3", "1", "ok")]);
    each(stream, null, (r) => expect(r).toEqual({ malformed: false, found: [["a", 1, 69999, long.slice(0, 1024), true], ["a", 2, 1, exact, false], ["a", 3, 1, "ok", false]] }));
  });
  test("an empty stream gives no record and no fault", () => {
    expect(parse(new Uint8Array(0), null)).toEqual({ malformed: false, found: [] });
  });
});

describe("invalid vectors give MALFORMED_GIT_OUTPUT", () => {
  const bad: [string, Uint8Array, string | null][] = [
    ["a wrong <oid>: prefix", rec(`${"f".repeat(40)}:a`, "1", "1", "x"), `${OID}:`],
    ["a name that is only the prefix", rec(`${OID}:`, "1", "1", "x"), `${OID}:`],
    ["an empty working-tree name", rec("", "1", "1", "x"), null],
    ["a zero line", rec("a", "0", "1", "x"), null],
    ["a zero column", rec("a", "1", "0", "x"), null],
    ["a leading zero", rec("a", "01", "1", "x"), null],
    ["a non-decimal column", rec("a", "1", "1a", "x"), null],
    ["an empty line number", rec("a", "", "1", "x"), null],
    ["a 16-digit line number", rec("a", "1".repeat(16), "1", "x"), null],
    ["a stream that ends inside the line bytes", rec("a", "1", "1", "x").subarray(0, -1), null],
    ["a stream that ends after the name", enc("a\0"), null],
    ["a stream that ends inside the name", enc("abc"), null],
    ["a 'Binary file' line outside the record form", enc("Binary file a matches\n"), null],
  ];
  for (const [what, stream, prefix] of bad) test(what, () => each(stream, prefix, (r) => expect(r.malformed).toBe(true)));
});

test("a false return of onRecord stops the parse, and end() then reports no fault", () => {
  const p = grepParser(null, () => false);
  p.push(Buffer.concat([rec("a", "1", "1", "x"), rec("a", "2", "1", "y").subarray(0, 3)]));
  p.end();
  expect({ malformed: p.malformed, records: p.records }).toEqual({ malformed: false, records: 1 });
});
