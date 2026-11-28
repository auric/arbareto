// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// 005 contract Δ3 "Windows path names" and 005 research R19: the Git for Windows rule for a repository path that becomes a pathspec item.
// This module has no import and no `process`, so the renderer can load it.

const COLON = 0x3a;
const HIGH_BIT = 0x80;

/**
 * True when Git for Windows would read `name` as path syntax, not as one repository path. Use it only on a native Windows route.
 * Sources, git-for-windows v2.56.0.windows.2: `is_dir_sep` (git-compat-util.h:149) takes `\` as a separator,
 * and `win32_has_dos_drive_prefix` (compat/win32/path-utils.c:7) takes the drive prefix below.
 * Git then resolves such a name on disk, UNC names included (`prefix_path_gently`, `abspath_part_inside_repo`, `strbuf_realpath`).
 */
export function windowsPathspecRefusal(name: string): boolean {
  if (name.includes("\\")) return true;
  if (name.split("/").some((c) => c === "" || c === "." || c === "..")) return true;
  const bytes = new TextEncoder().encode(name);
  // `win32_has_dos_drive_prefix`: a nonzero ASCII byte and `:`; or the bytes of one UTF-8 character, at most up to index 3, and `:`.
  if ((bytes[0]! & HIGH_BIT) === 0) return bytes[0] !== 0 && bytes[1] === COLON;
  let i = 1;
  while (i < 4 && (bytes[i]! & HIGH_BIT) !== 0) i++;
  return bytes[i] === COLON;
}
