// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T062 (plan.md "0.1.8 speed and memory" C2): `folderBytes` gives the same count as `encodedBytes` of each folder value.

import { expect, test } from "bun:test";
import { folderBytes, folderValue, type TreeKind } from "../../src/git-service/commit-tree";
import { encodedBytes } from "../../src/git-service/read-steps";
import { printOrigin } from "../origin";

printOrigin("../../src/git-service/commit-tree.ts", import.meta.dir);

type Folder = Parameters<typeof folderValue>[0];
const KINDS: TreeKind[] = ["folder", "file", "executable", "link", "submodule"];
const REASONS: Folder["reason"][] = [null, "STATUS_LISTING_BYTES", "STATUS_LISTING_RECORDS", "FILE_TREE_RETAINED_RECORDS", "COMMIT_CHANGES_RESULT_BYTES"];
// The record digit edges, and name lengths 1 to 6 for each base64 padding form. 0xff and 0xc3 give the base64 characters "+" and "/".
const RECORDS = [0, 9, 10, 99, 100, 99_999, 100_000, 2_147_483_647];
const name = (i: number) => Uint8Array.from({ length: 1 + (i % 6) }, (_, j) => [0x61, 0xff, 0xc3, 0x3e, 0x3f, 0x00][(i + j) % 6]!);
const entries = (count: number) => Array.from({ length: count }, (_, i) => ({ record: RECORDS[i % RECORDS.length]!, kind: KINDS[i % KINDS.length]!, name: name(i), oid: "0".repeat(40) }));

test("folderBytes equals encodedBytes for each path length, kind, name length, record digit count, entry count, and completeness", () => {
  const cases: Folder[] = [];
  for (const path of ["", "a", "ab", "abc", "d/ü"]) for (const reason of REASONS) for (const count of [0, 1, 2, 3, 41]) cases.push({ folderId: crypto.randomUUID(), path: new TextEncoder().encode(path), entries: entries(count), reason });
  for (const c of cases) {
    const value = folderValue(c);
    expect({ path: c.path, reason: c.reason, count: c.entries.length, bytes: folderBytes(value) }).toEqual({ path: c.path, reason: c.reason, count: c.entries.length, bytes: encodedBytes(value) });
  }
});
