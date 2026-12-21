// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T072 (plan.md "0.1.8 speed and memory" 2a): the renderer base64 decode of `bytesOf` and `textOf`.

import { expect, test } from "bun:test";
import { bytesOf } from "../../src/frontend/state/commit-tree";
import { contentText, textOf } from "../../src/frontend/state/history-view";
import { printOrigin } from "../origin";

for (const source of ["../../src/frontend/state/commit-tree.ts", "../../src/frontend/state/history-view.ts"]) printOrigin(source, import.meta.dir);

const ALL = Uint8Array.from({ length: 256 }, (_, i) => i);
const lossy = new TextDecoder("utf-8");

// The lengths 254, 255, and 256 give each base64 padding form. Each input ends with a non-zero byte.
test("bytesOf and textOf give back every byte value 0 to 255 for each base64 padding form", () => {
  for (const length of [254, 255, 256]) {
    const bytes = ALL.subarray(256 - length);
    const base64 = Buffer.from(bytes).toString("base64");
    expect(bytesOf(base64)).toEqual(bytes);
    expect(textOf(base64)).toBe(lossy.decode(bytes));
  }
  expect(bytesOf("")).toEqual(new Uint8Array());
});

test("a name keeps a leading U+FEFF, and file content drops it as a byte order mark (T076)", () => {
  const base64 = Buffer.from("\ufeffbom", "utf8").toString("base64");
  expect(textOf(base64)).toBe("\ufeffbom");
  expect(contentText(base64)).toBe("bom");
});
