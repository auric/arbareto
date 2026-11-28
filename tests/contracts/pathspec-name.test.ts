// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { describe, expect, test } from "bun:test";
import { windowsPathspecRefusal } from "../../src/contracts/pathspec-name";
import { printOrigin } from "../origin";

printOrigin("../../src/contracts/pathspec-name.ts", import.meta.dir);

// 005 contract Δ3 "Windows path names" and 005 research R19: `is_dir_sep` and `win32_has_dos_drive_prefix` of git-for-windows v2.56.0.windows.2.
describe("windowsPathspecRefusal", () => {
  test("a separator, a drive prefix, an empty component, . and .. refuse", () => {
    for (const name of ["C:\\x", "C:x", "a:b", "ä:x", "\\\\host\\share\\x", "\\\\.\\C:\\x", "\\\\?\\C:\\x", "\\x", "sub\\b", "..", ".", "a/../b", "/x", "x:", "a/", "a//b", ""]) {
      expect({ name, refused: windowsPathspecRefusal(name) }).toEqual({ name, refused: true });
    }
  });

  test("ordinary names pass, also Windows device names and a colon after the first character", () => {
    for (const name of ["aux.c", "a/b.c", "ab:c", "ä", "äb:c", "CON", "a./b ", ".a/..b"]) expect({ name, refused: windowsPathspecRefusal(name) }).toEqual({ name, refused: false });
  });
});
