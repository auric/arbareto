// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 022 spec FR-012: true when a case-insensitive file system can store both names at one path.
// NTFS compares names as binary UTF-16 units, except for case (Microsoft Learn "Handling Sorting in Your Applications", `CompareStringOrdinal`), so the lengths must be equal.
// Only ASCII letters fold here. A non-ASCII unit against another unit is undecided and counts as true.
// shortcut: Windows only. A file system that also folds names of different lengths needs another rule before macOS support.
export function samePath(a: string, b: string): boolean {
  const [x, y] = [a, b].map((s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase())) as [string, string];
  return x.length === y.length && x.split("").every((c, i) => c === y[i] || c > "\x7f" || y[i]! > "\x7f");
}

// Feature 022 spec FR-012: one slash-separated name is at, below, or above the other one.
export function nestedNames(a: string, b: string, same: (a: string, b: string) => boolean = samePath): boolean {
  const [x, y] = [a.split("/"), b.split("/")];
  const depth = Math.min(x.length, y.length);
  return same(x.slice(0, depth).join("/"), y.slice(0, depth).join("/"));
}
