// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The version forms and the order of the Git admission (`admission.ts`). This module uses no `process`, so the renderer can load it (tests/git/portable-imports.test.ts).
export const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:\.windows\.(\d+))?$/;
// T412 and T413: the image header decides the build, so any suffix passes, as in `checkWslVersion`. The register `version` field is printable ASCII.
export const OTHER_VERSION = /^(\d+)\.(\d+)\.(\d+)[\x21-\x7e]*$/;

// Numeric parts of a version. The Windows rule needs `windows.N`. The other rule compares `major.minor.patch`.
export function versionParts(version: string, windows: boolean): bigint[] | null {
  if (!windows) return OTHER_VERSION.exec(version)?.slice(1, 4).map(BigInt) ?? null;
  const m = VERSION.exec(version);
  return m && m[4] !== undefined ? m.slice(1, 5).map(BigInt) : null;
}

export function compareParts(a: bigint[], b: bigint[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

/** True only when both versions have an order and `version` is the lower one. The form of `minimum` selects the rule: only the Windows minimum has `windows.N`. */
export function isLowerVersion(version: string, minimum: string): boolean {
  const windows = versionParts(minimum, true) !== null;
  const [found, needed] = [versionParts(version, windows), versionParts(minimum, windows)];
  return found !== null && needed !== null && compareParts(found, needed) < 0;
}
